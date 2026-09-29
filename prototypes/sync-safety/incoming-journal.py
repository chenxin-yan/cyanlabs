# THROWAWAY: dependency-scoped whole-subtree journal plus stationary edits / isolated file creates, deletes and known-ID moves;
# tiny ASCII fixtures, one serialized worker.
import base64
import errno
import hashlib
import importlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import uuid

native = importlib.import_module("directory-apply")
delete = importlib.import_module("directory-delete")
FLAGS, Stop, identity, info, save, load, checkpoint = (native.FLAGS, native.Stop, native.identity, native.info,
                                                        native.save, native.load, native.checkpoint)
NAME = re.compile(r"^[A-Za-z0-9_.-]+$")
DIGEST = re.compile(r"^[0-9a-f]{64}$")


def excluded(name):
    return name.lower() in [".git", ".ds_store"] or name.startswith("._")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def live(tree, i):
    return tree.get(i) is not None and not tree[i]["deleted"]


def path(tree, i):
    parts = []
    for _ in range(len(tree) + 1):
        entry = tree.get(i)
        if entry is None:
            raise Stop("unsupported-tree")
        parts.append(entry["name"])
        if entry["parent"] == "root":
            return "/".join(reversed(parts))
        i = entry["parent"]
    raise Stop("unsupported-tree")


def key(tree, i):
    return path(tree, i).split("/")[0].lower()


def shape(tree, ids):
    return {path(tree, i): [tree[i]["kind"]] + ([tree[i]["hash"]] if tree[i]["kind"] == "file" else []) for i in ids}


def strip(scan):
    return {name: [item[0]] + item[2:3] for name, item in scan.items()}


def subtree(fd, name):
    """One top-level entry and its descendants, descriptor-relative and no-follow; exclusions stop."""
    s = info(fd, name)
    if s is None:
        return {}
    if excluded(name):
        raise Stop("excluded-review")
    if stat.S_ISDIR(s.st_mode):
        child = os.open(name, FLAGS, dir_fd=fd)
        try:
            if identity(os.fstat(child)) != identity(s):
                raise Stop("changed-identity")
            return {name: ["dir", identity(s)], **native.inventory(child, name + "/", stop_at_exclusions=True)}
        finally:
            os.close(child)
    if stat.S_ISREG(s.st_mode):
        child = os.open(name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=fd)
        with os.fdopen(child, "rb") as stream:
            first, data, last = os.fstat(stream.fileno()), stream.read(), os.fstat(stream.fileno())
        if identity(first) != identity(s) or (first.st_size, first.st_mtime_ns, first.st_ctime_ns) != (
                last.st_size, last.st_mtime_ns, last.st_ctime_ns):
            raise Stop("changing-scan")
        return {name: ["file", identity(s), sha(data)]}
    raise Stop("unsupported-kind")


def scan(fd, names):
    result = {}
    for name in names:
        result.update(subtree(fd, name))
    return result


def components(baseline, snapshot):
    """(owner keys, changed entry ids) per dependency-connected component."""
    groups = []
    for i in set(baseline) | set(snapshot):
        if i == "root" or baseline.get(i) == snapshot.get(i):
            continue
        # Connect an entry's old and new top-level owner; equal case-folded names are the same owner.
        merged, ids = {key(tree, i) for tree in (baseline, snapshot) if live(tree, i)}, {i}
        for group in [g for g in groups if g[0] & merged]:
            merged |= group[0]
            ids |= group[1]
            groups.remove(group)
        if merged:
            groups.append((merged, ids))
    return sorted(groups, key=lambda g: sorted(g[0]))


def stationary(before, after):
    """An existing regular file whose only change is content: same identity, parent, name, placement and liveness."""
    fixed = [k for k in (before or {}) if k not in ["content", "hash"]]
    return (before is not None and after is not None and before["kind"] == "file" and not before["deleted"]
            and set(before) == set(after) and all(before[k] == after[k] for k in fixed))


def ancestors(tree, i, historical=False):
    """Original logical ancestry, including root; cycles and missing/non-directory parents are invalid. Live entries need
    live ancestors. A tombstone's (historical) ancestors may be deleted directories, but never above a live one."""
    found, alive = {}, not historical
    parent = tree[i]["parent"]
    while True:
        entry = tree.get(parent)
        if parent in found or entry is None or entry["kind"] != "dir" or (alive and entry["deleted"]):
            raise Stop("unsupported-tree")
        found[parent] = entry
        if parent == "root":
            return found
        alive = alive or not entry["deleted"]
        parent = entry["parent"]


def creation(tree, snapshot, i):
    return (i not in tree and live(snapshot, i) and snapshot[i]["kind"] == "file"
            and all(tree.get(a) == e for a, e in ancestors(snapshot, i).items()))


def deletion(tree, snapshot, i):
    """A live baseline file tombstoned in place, as decide(delete): only deleted and place + 1 change; ancestry unchanged."""
    before, after = tree.get(i), snapshot.get(i)
    if not (live(tree, i) and before["kind"] == "file" and after is not None and after["deleted"] is True
            and set(before) == set(after) and after["place"] == before["place"] + 1
            and all(before[k] == after[k] for k in before if k not in ["deleted", "place"])):
        return False
    try:
        return all(tree.get(a) == e for a, e in ancestors(snapshot, i).items())
    except Stop:
        return False  # A tombstoned or malformed ancestor is directory deletion, not an isolated file.


def moved(tree, snapshot, i):
    """A live baseline file renamed/reparented by ID, as decide(move): only parent/name (a real change) and place + 1 differ;
    its original AND final logical ancestry, including root, are live directories identical in baseline and snapshot."""
    before, after = tree.get(i), snapshot.get(i)
    if not (live(tree, i) and before["kind"] == "file" and live(snapshot, i) and set(before) == set(after)
            and after["place"] == before["place"] + 1 and (after["parent"], after["name"]) != (before["parent"], before["name"])
            and all(before[k] == after[k] for k in before if k not in ["parent", "name", "place"])):
        return False
    try:
        return (all(snapshot.get(a) == e for a, e in ancestors(tree, i).items())
                and all(tree.get(a) == e for a, e in ancestors(snapshot, i).items()))
    except Stop:
        return False  # A new, moved or deleted ancestor is directory structure, not an isolated file move.


def claims(tree, snapshot, i):
    """Case-fold paths one file operation occupies: a move claims both endpoints (one claim when case-only)."""
    return {path(snapshot, i).lower()} | ({path(tree, i).lower()} if moved(tree, snapshot, i) else set())


def record(entry):
    """Portable spelling, exclusions, supported kind and file digest of one live or tombstoned record."""
    name = entry["name"]
    if not NAME.fullmatch(name) or name in [".", ".."] or excluded(name):
        raise Stop("unsupported-name")
    if entry["kind"] not in ["file", "dir"] or (entry["kind"] == "file" and not DIGEST.fullmatch(entry["hash"] or "")):
        raise Stop("unsupported-kind")


def history(tree, ids):
    """Tombstones are historical records, not namespace occupants: well-formed below existing directories, no sibling check."""
    for i in ids:
        record(tree[i])
        ancestors(tree, i, historical=True)


def validate(snapshot, ids):
    siblings = set()
    for i in ids:
        entry = snapshot[i]
        name = entry["name"]
        record(entry)
        if entry["parent"] != "root" and (not live(snapshot, entry["parent"]) or snapshot[entry["parent"]]["kind"] != "dir"):
            raise Stop("unsupported-tree")
        if (entry["parent"], name.lower()) in siblings:
            raise Stop("collision-review")
        siblings.add((entry["parent"], name.lower()))
        ancestors(snapshot, i)


def stage(target, objects, digest):
    """Verified hub bytes, flushed at a private new path; a corrupt transfer stops before any journal exists."""
    data = (Path(objects) / digest).read_bytes()
    if sha(data) != digest:
        raise Stop("incoming-hash-review")
    with open(target, "xb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


def plan(base, state, root, baseline, snapshot, objects, keys, fault):
    tree = baseline["tree"]
    before = {i: e for i, e in tree.items() if i != "root" and live(tree, i) and key(tree, i) in keys}
    new = sorted(i for i in snapshot if i != "root" and live(snapshot, i) and key(snapshot, i) in keys)
    validate(snapshot, new)
    old_roots = sorted(e["name"] for e in before.values() if e["parent"] == "root")
    new_roots = sorted(snapshot[i]["name"] for i in new if snapshot[i]["parent"] == "root")
    # Local extra/missing/changed material in the affected owners stops this component only.
    if sorted(n for n in os.listdir(root) if n.lower() in keys) != old_roots:
        raise Stop("pending-local")
    old = scan(root, old_roots)
    if strip(old) != shape(tree, before):
        raise Stop("pending-local")
    op = uuid.uuid4().hex
    folder = base / "state" / "ops" / op
    (folder / "staged").mkdir(parents=True)
    (folder / "held").mkdir()
    for i in sorted(new, key=lambda i: path(snapshot, i).count("/")):
        target = folder / "staged" / path(snapshot, i)
        if snapshot[i]["kind"] == "dir":
            target.mkdir()
            continue
        stage(target, objects, snapshot[i]["hash"])
    for directory in sorted(folder.rglob("*"), key=lambda p: -len(p.parts)) + [folder / "staged", folder, folder.parent]:
        if directory.is_dir():
            flushed = os.open(directory, FLAGS)
            os.fsync(flushed)
            os.close(flushed)
    staged = os.open(folder / "staged", FLAGS)
    try:
        staged_scan = scan(staged, new_roots)
    finally:
        os.close(staged)
    if strip(staged_scan) != shape(snapshot, new):
        raise Stop("staged-review")
    checkpoint("staged", fault)
    after = {i: snapshot.get(i) for i in sorted(set(before) | set(new))}
    # Durable recovery context: each captured tombstone's validated ancestry, which the baseline may never have held.
    kept = {a: e for i, t in after.items() if t is not None and t["deleted"] for a, e in ancestors(snapshot, i, True).items()}
    journal = {"id": op, "keys": sorted(keys), "before": before, "after": after, "history": kept,
               "old": old, "new": staged_scan, "old_roots": old_roots, "new_roots": new_roots, "phase": "planned"}
    fd = os.open(folder, FLAGS)
    try:
        save(fd, "journal.json", journal)
    finally:
        os.close(fd)
    checkpoint("planned", fault)
    return advance(base, state, root, journal, fault)


def within(scanned, roots):
    return {name: item for name, item in scanned.items() if name.split("/")[0] in roots}


def advance(base, state, root, journal, fault):
    folder = base / "state" / "ops" / journal["id"]
    op, held, staged = os.open(folder, FLAGS), os.open(folder / "held", FLAGS), os.open(folder / "staged", FLAGS)
    try:
        baseline, current = touched_baseline(state, journal)
        if journal["phase"] == "planned":
            for name in journal["old_roots"]:
                h = info(held, name)
                if h is not None and identity(h) != journal["old"][name][1]:
                    raise Stop("held-identity-review")
            pending = [n for n in journal["old_roots"] if info(held, n) is None]
            try:
                if fault == "git-before-hold":
                    os.mkdir(os.path.join(pending[0], ".git"), dir_fd=root)
                names = sorted(n for n in os.listdir(root) if n.lower() in journal["keys"])
                if names != pending or scan(root, pending) != within(journal["old"], pending):
                    raise Stop("changed-tree")
            except Stop:
                if len(pending) == len(journal["old_roots"]):
                    # Nothing displaced yet: archive the abandoned plan so it cannot fence or install later.
                    journal["phase"] = "cancelled"
                    save(op, "journal.json", journal)
                raise
            for name in pending:
                native.exclusive(root, name, held, name)
                checkpoint("held-one", fault)
            # A recovered displacement may have died inside exclusive() before its parent flushes.
            os.fsync(root)
            os.fsync(held)
            journal["phase"] = "held"
            save(op, "journal.json", journal)
            checkpoint("held", fault)
        if journal["phase"] == "held":
            for name in journal["old_roots"]:
                h = info(held, name)
                if h is None or identity(h) != journal["old"][name][1]:
                    raise Stop("held-identity-review")
            if fault == "git-in-held":
                os.mkdir(os.path.join(journal["old_roots"][0], ".git"), dir_fd=held)
            if scan(held, journal["old_roots"]) != journal["old"]:
                raise Stop("changed-held-review")
            for name in journal["new_roots"]:
                occupant = info(root, name)
                if occupant is not None and identity(occupant) == journal["new"][name][1]:
                    continue  # This operation's own earlier publication.
                s = info(staged, name)
                if s is None or identity(s) != journal["new"][name][1]:
                    raise Stop("missing-staged-review")
                # Observed ASCII aliases stop; only the exact final name is reserved by the native flag.
                if any(n.lower() == name.lower() for n in os.listdir(root)):
                    raise Stop("occupied")
                if scan(staged, [name]) != within(journal["new"], [name]):
                    raise Stop("staged-review")
                if fault == "occupy-at-publish":
                    os.mkdir(name, dir_fd=root)
                native.exclusive(staged, name, root, name)
                checkpoint("published-one", fault)
            for name in journal["new_roots"]:
                occupant = info(root, name)
                if occupant is None or identity(occupant) != journal["new"][name][1]:
                    raise Stop("destination-review")
                if any(n != name and n.lower() == name.lower() for n in os.listdir(root)):
                    raise Stop("occupied")
            os.fsync(root)
            os.fsync(staged)
            journal["phase"] = "published"
            save(op, "journal.json", journal)
            checkpoint("published", fault)
        return finish(state, op, journal, baseline, current, fault)
    finally:
        for fd in [staged, held, op]:
            os.close(fd)


def touched_baseline(state, journal):
    """Touched baseline entries must still be this operation's before values; only its own merge may leave after values."""
    baseline = load(state, "baseline.json")
    touched = journal["after"]
    # Only captured evidence can validate original intent; later baseline delivery must not supply missing ancestry.
    # Legacy journals without enough captured context stop for review, unrebased and unrepaired.
    context = {i: e for i, e in {**journal["before"], **journal.get("ancestors", {}),
                               **journal.get("history", {}), **touched}.items() if e is not None}
    history(context, [i for i, e in touched.items() if e is not None and e["deleted"]])
    if any(baseline["tree"].get(i) != e for i, e in journal.get("ancestors", {}).items()):
        raise Stop("baseline-review")
    if "file" in journal:
        # ponytail: linear namespace scan per file; index siblings if tree size makes this costly.
        # Both endpoints of a move (its before and after names); the same name for any other file operation.
        for entry in [touched[journal["file"]], journal["before"].get(journal["file"])]:
            if entry is not None and any(i != journal["file"] and live(baseline["tree"], i) and e["parent"] == entry["parent"]
                                         and e["name"].lower() == entry["name"].lower() for i, e in baseline["tree"].items()):
                raise Stop("baseline-review")  # Even a physically absent baseline-owned name is not free.
    current = {i: baseline["tree"].get(i) for i in touched}
    if current != {i: journal["before"].get(i) for i in touched} and not (
            journal["phase"] == "published" and current == touched):
        raise Stop("baseline-review")
    return baseline, current


def finish(state, op, journal, baseline, current, fault):
    """Merge only the touched entries, then record local completion; a replay never rewrites working files."""
    touched = journal["after"]
    if journal["phase"] == "published":
        if current != touched:
            tree = dict(baseline["tree"])
            for i, entry in touched.items():
                if entry is None:
                    tree.pop(i, None)
                else:
                    tree[i] = entry
            save(state, "baseline.json", {**baseline, "tree": tree})
        checkpoint("baseline", fault)
        journal["phase"] = "complete"
        save(op, "journal.json", journal)
        checkpoint("complete", fault)
    if journal["phase"] != "complete":
        raise Stop("phase-review")
    return "completed"


def walk(root, rel):
    """No-follow descent to rel's parent by exact listed names; returns that descriptor and every ancestor's identity."""
    fd, pins, parts = os.dup(root), {}, rel.split("/")
    try:
        for n, part in enumerate(parts[:-1]):
            if [n for n in os.listdir(fd) if n.lower() == part.lower()] != [part]:
                raise Stop("ancestor-review")  # Missing, aliased, or coexisting case-fold spellings.
            child = os.open(part, FLAGS, dir_fd=fd)
            os.close(fd)
            fd = child
            pins["/".join(parts[:n + 1])] = ["dir", identity(os.fstat(fd))]
    except (OSError, Stop):
        os.close(fd)
        raise Stop("ancestor-review")  # Replaced by a file, symlink or unreadable directory.
    return fd, pins


def pinned(root, rel, expected):
    fd, pins = walk(root, rel)
    if pins != expected:
        os.close(fd)
        raise Stop("ancestor-review")
    return fd


def spellings(parent, name):
    return [n for n in os.listdir(parent) if n.lower() == name.lower()]


def target(parent, name):
    """The exact no-follow target, with no case-fold alias beside it; symlinks/dirs/missing are not this file."""
    if [n for n in os.listdir(parent) if n.lower() == name.lower()] != [name]:
        raise Stop("changed-tree")
    return subtree(parent, name)


def plan_file(base, state, root, baseline, snapshot, objects, i, fault):
    """Stage one file; creates hold nothing, edits/deletes/moves hold only their original, never siblings/ancestors."""
    tree = baseline["tree"]
    creating, deleting, moving = creation(tree, snapshot, i), deletion(tree, snapshot, i), moved(tree, snapshot, i)
    if not (creating or deleting or moving) and (not stationary(tree.get(i), snapshot.get(i)) or path(snapshot, i) != path(tree, i)):
        raise Stop("unsupported-tree")
    validate(snapshot, [i])  # A tombstone's spelling, kind, digest and live ancestry too.
    rel = path(snapshot, i)
    source = path(tree, i) if moving else rel  # A move holds its original source; everything else one path.
    name, original = rel.split("/")[-1], source.split("/")[-1]
    parent, pins = walk(root, rel)
    origin, source_pins = parent, pins
    try:
        if moving:
            origin, source_pins = walk(root, source)
        old = {}
        if creating:
            if any(n.lower() == name.lower() for n in os.listdir(parent)):
                raise Stop("occupied")
        else:
            try:
                old = target(origin, original)
            except Stop as error:
                raise Stop("pending-local" if str(error) == "changed-tree" else str(error))
            if strip(old) != {original: ["file", tree[i]["hash"]]}:
                raise Stop("pending-local")  # The dirty target stops itself; siblings are not inspected.
        # Any kind, equal bytes or alias occupies a move's destination, except a case-only move's own source spelling.
        if moving and spellings(parent, name) != ([original] if source.lower() == rel.lower() else []):
            raise Stop("occupied")
    finally:
        os.close(parent)
        if origin != parent:
            os.close(origin)
    op = uuid.uuid4().hex
    folder = base / "state" / "ops" / op
    (folder / "staged").mkdir(parents=True)
    (folder / "held").mkdir()
    if not deleting:
        stage(folder / "staged" / name, objects, snapshot[i]["hash"])
    for directory in [folder / "held", folder / "staged", folder, folder.parent]:
        flushed = os.open(directory, FLAGS)
        os.fsync(flushed)
        os.close(flushed)
    staged = os.open(folder / "staged", FLAGS)
    try:
        new = subtree(staged, name) if not deleting else {}
    finally:
        os.close(staged)
    if not deleting and strip(new) != {name: ["file", snapshot[i]["hash"]]}:
        raise Stop("staged-review")
    checkpoint("staged", fault)
    # A move's endpoints are one operation: both owners, both physical pins and the union of both logical ancestries.
    journal = {"id": op, "file": i, "path": rel, "pins": pins, "keys": sorted({key(snapshot, i), key(tree, i)}) if moving
               else [key(snapshot, i)], "ancestors": {**ancestors(tree, i), **ancestors(snapshot, i)} if moving
               else ancestors(snapshot, i), "before": {} if creating else {i: tree[i]},
               "after": {i: snapshot[i]}, "old": old, "new": new, "old_roots": [] if creating else [original],
               "new_roots": [] if deleting else [name], "phase": "planned"}
    if moving:
        journal.update(source=source, source_pins=source_pins)
    fd = os.open(folder, FLAGS)
    try:
        save(fd, "journal.json", journal)
    finally:
        os.close(fd)
    checkpoint("planned", fault)
    return advance_file(base, state, root, journal, fault)


def advance_file(base, state, root, journal, fault):
    folder = base / "state" / "ops" / journal["id"]
    moving, source = "source" in journal, journal.get("source", journal["path"])
    name, original = journal["path"].split("/")[-1], source.split("/")[-1]
    # Only a case-only move's own spelling may share its destination's case-fold name, in the same pinned parent.
    own = [original] if moving and source.lower() == journal["path"].lower() else []
    creating, deleting = not journal["old_roots"], not journal["new_roots"]
    op, held, staged = os.open(folder, FLAGS), os.open(folder / "held", FLAGS), os.open(folder / "staged", FLAGS)
    parent = origin = None  # Destination and source parents; the same descriptor unless moving.
    try:
        baseline, current = touched_baseline(state, journal)
        if journal["phase"] in ["planned", "held"]:
            displaced = info(held, original)
            if displaced is not None and (creating or identity(displaced) != journal["old"][original][1]):
                raise Stop("held-identity-review")
            try:
                parent = pinned(root, journal["path"], journal["pins"])
                origin = pinned(root, source, journal["source_pins"]) if moving else parent
                if journal["phase"] == "planned" and creating:
                    if any(n.lower() == name.lower() for n in os.listdir(parent)):
                        raise Stop("occupied")
                elif journal["phase"] == "planned" and displaced is None:
                    if fault == "dirty-before-hold":
                        with open(os.open(original, os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW, dir_fd=origin), "ab") as stream:
                            stream.write(b"!")
                    if target(origin, original) != journal["old"]:
                        raise Stop("changed-tree")
                    if moving and spellings(parent, name) != own:
                        raise Stop("occupied")  # Equal bytes, aliases and hard links occupy a destination too.
            except Stop:
                if journal["phase"] == "planned" and displaced is None and not creating:
                    # Nothing displaced yet: archive the abandoned edit plan so it cannot fence or install later.
                    journal["phase"] = "cancelled"
                    save(op, "journal.json", journal)
                raise
        if journal["phase"] == "planned":
            if not creating and info(held, original) is None:
                native.exclusive(origin, original, held, original)
                checkpoint("held-one", fault)
            # A recovered displacement may have died inside exclusive() before its parent flushes.
            os.fsync(origin)
            os.fsync(held)
            journal["phase"] = "held"
            save(op, "journal.json", journal)
            checkpoint("held", fault)
        if journal["phase"] == "held":
            if scan(held, journal["old_roots"]) != journal["old"]:
                raise Stop("changed-held-review")  # A late write before publication pins its bytes in held/.
            occupant = info(parent, name)
            if not deleting and (occupant is None or identity(occupant) != journal["new"][name][1]):
                s = info(staged, name)
                if s is None or identity(s) != journal["new"][name][1]:
                    raise Stop("missing-staged-review")
                # Observed ASCII aliases stop; only the exact final name is reserved by the native flag.
                if any(n.lower() == name.lower() for n in os.listdir(parent)):
                    raise Stop("occupied")
                if scan(staged, [name]) != journal["new"]:
                    raise Stop("staged-review")
                if fault == "occupy-at-publish":
                    with open(os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644, dir_fd=parent), "wb") as stream:
                        stream.write(b"occupant")
                native.exclusive(staged, name, parent, name)
                checkpoint("published-one", fault)
        if journal["phase"] in ["held", "published"] and current != journal["after"]:
            for fd in {parent, origin} - {None}:
                os.close(fd)
            parent = origin = None
            # ponytail: check/rename is not atomic with external ancestor changes; recheck before acknowledging.
            parent = pinned(root, journal["path"], journal["pins"])
            origin = pinned(root, source, journal["source_pins"]) if moving else parent
            occupant = info(parent, name)
            if deleting:
                if any(n.lower() == name.lower() for n in os.listdir(parent)):
                    raise Stop("occupied")  # A recreated source or alias survives and stops delivery, even with equal bytes.
                if scan(held, journal["old_roots"]) != journal["old"]:
                    raise Stop("changed-held-review")  # The same retained inode and bytes, never a second occupant.
            elif occupant is None or identity(occupant) != journal["new"][name][1]:
                raise Stop("destination-review")
            elif [n for n in os.listdir(parent) if n.lower() == name.lower()] != [name]:
                raise Stop("occupied")
            if moving:
                # Source absence, except a case-only move's own published spelling; a recreation survives and stops.
                if spellings(origin, original) != ([name] if own else []):
                    raise Stop("occupied")
                if scan(held, journal["old_roots"]) != journal["old"]:
                    raise Stop("changed-held-review")  # The same retained inode and bytes, never a second occupant.
                os.fsync(origin)
                os.fsync(held)
            os.fsync(parent)
            os.fsync(staged)
        if journal["phase"] == "held":
            journal["phase"] = "published"
            save(op, "journal.json", journal)
            checkpoint("published", fault)
        return finish(state, op, journal, baseline, current, fault)
    finally:
        for fd in [staged, held, op] + sorted({parent, origin} - {None}):
            os.close(fd)


def resume(base, state, root, journal, fault):
    return (advance_file if "file" in journal else advance)(base, state, root, journal, fault)


def journals(base):
    ops = base / "state" / "ops"
    # ponytail: completed/cancelled journals, staged leftovers and held originals are pinned forever; no tree GC.
    return [json.loads((ops / name / "journal.json").read_text())
            for name in sorted(os.listdir(ops)) if (ops / name / "journal.json").exists()]


def pending(base):
    """Every durable outbox request (unknown, conflicted or unsettled) with the owners persisted at freeze."""
    outbox = base / "state" / "outbox"
    return [json.loads((outbox / name).read_text()) for name in sorted(os.listdir(outbox)) if name.endswith(".json")]


def waiting(base):
    """Owners of requests whose outcome is unknown or accepted-but-unsettled; a recorded conflict no longer waits."""
    outcomes, owners = base / "state" / "outcomes", set()
    for record in pending(base):
        known = outcomes / (record["request"]["id"] + ".json")
        if not (known.exists() and json.loads(known.read_text())["kind"] == "conflict"):
            owners |= set(record["owners"])
    return owners


def busy(base):
    return {k for journal in journals(base) if journal["phase"] not in ["complete", "cancelled"] for k in journal["keys"]}


def keep(folder, data):
    """Flush exact bytes as folder/<sha256>; a differing existing object is kept as evidence and stops."""
    blob = folder / sha(data)
    if blob.exists():
        if blob.read_bytes() != data:
            raise Stop("capture-corrupt-review")
        return
    with open(blob.with_suffix(".next"), "wb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(blob.with_suffix(".next"), blob)
    flushed = os.open(folder, FLAGS)
    os.fsync(flushed)
    os.close(flushed)


def outcome(action):
    try:
        return action()
    except Stop as error:
        return str(error)
    except OSError as error:
        return "occupied" if error.errno == errno.EEXIST else f"io-review:{error.errno}"


def opened(base, fn):
    if not base.name.startswith("os-sync-PROTOTYPE-incoming-"):
        raise ValueError("not a prototype fixture")
    state = os.open(base / "state", FLAGS)
    root = None
    try:
        if info(state, "baseline.json") is None:
            return {"*": "baseline-review"}
        baseline = load(state, "baseline.json")
        try:
            root = os.open(base / "atlas", FLAGS)
        except OSError:
            return {"*": "root-review"}
        if identity(os.fstat(root)) != baseline["root"]:
            return {"*": "root-review"}
        try:
            with os.fdopen(os.open("config.json", os.O_RDONLY | os.O_NOFOLLOW, dir_fd=state), "rb") as stream:
                if sha(stream.read()) != baseline["policy"]:
                    return {"*": "config-review"}
        except OSError:
            return {"*": "config-review"}
        return fn(state, root, baseline)
    finally:
        if root is not None:
            os.close(root)
        os.close(state)


def pull(base, snapshot, objects, fault=""):
    def run(state, root, baseline):
        # Reject malformed protocol records before path construction or any recovery/publication.
        if (not isinstance(snapshot, dict) or "root" not in snapshot or any(
                not isinstance(e, dict) or not {"parent", "name", "kind", "content", "place", "hash", "deleted"} <= e.keys()
                or not isinstance(e["name"], str) or not isinstance(e["deleted"], bool)
                or any(type(e[k]) is not int or e[k] < 0 for k in ["content", "place"])
                or (i != "root" and not isinstance(e["parent"], str))
                or not isinstance(e["hash"], (str, type(None))) for i, e in snapshot.items())
                or snapshot["root"]["parent"] is not None or snapshot["root"]["name"] != ""
                or snapshot["root"]["kind"] != "dir" or snapshot["root"]["deleted"]):
            return {"*": "unsupported-tree"}
        # Every tombstone, even one no live component or changed entry would reach, before any recovery or publication.
        checked = outcome(lambda: history(snapshot, [i for i in snapshot if snapshot[i]["deleted"]]))
        if checked is not None:
            return {"*": checked}
        # fenced: owners closed to all delivery; guarded: owners closed to whole-owner delivery only;
        # pinned: identities AND case-fold paths closed to per-file delivery.
        results, fenced, guarded, pinned_entries, pinned_paths = {}, set(), set(), set(), set()
        for journal in journals(base):
            if journal["phase"] in ["complete", "cancelled"]:
                continue
            status = outcome(lambda: resume(base, state, root, journal, fault))
            results[journal.get("path") or ",".join(journal["keys"])] = status
            if status != "completed" and "file" in journal:
                guarded |= set(journal["keys"])
                pinned_entries.add(journal["file"])
                pinned_paths |= {journal["path"].lower(), journal.get("source", journal["path"]).lower()}  # Both move endpoints.
            elif status != "completed":
                fenced |= set(journal["keys"])
        baseline = load(state, "baseline.json")
        for record in pending(base):
            # A frozen request is protected whether its outcome is unknown, conflicted or accepted-but-unsettled.
            operations = record["request"]["operations"]
            if record["structure"] or not operations or any(o["op"] != "edit" for o in operations):
                fenced |= set(record["owners"])  # Structural or ambiguous: its full connected owners.
            else:
                guarded |= set(record["owners"])
                entries = {o["entry"] for o in operations} | set(record["before"]) | set(record["after"])
                pinned_entries |= entries
                # Before/after may claim paths not occupied today. Protect those too, without rewriting the request.
                try:
                    for claimed in [baseline["tree"], {**baseline["tree"], **record["before"]},
                                    {**baseline["tree"], **record["after"]}]:
                        for i in entries:
                            if live(claimed, i):
                                pinned_paths.add(path(claimed, i).lower())
                    if any(not any(live(t, o["entry"]) for t in [baseline["tree"], record["before"], record["after"]])
                           for o in operations):
                        fenced |= set(record["owners"])
                except Stop:
                    fenced |= set(record["owners"])  # Ambiguous ancestry cannot grant a narrower reservation.
        tree = baseline["tree"]
        groups = outcome(lambda: components(tree, snapshot))
        if isinstance(groups, str):
            return {**results, "*": groups}
        for keys, ids in groups:
            label = ",".join(sorted(keys))
            if keys & fenced:
                results.setdefault(label, "fenced")  # Keep an active journal's own stop reason for the same owners.
                continue
            # Validate the whole live namespace BEFORE splitting, including unchanged baseline-owned siblings.
            checked = outcome(lambda: validate(snapshot, [i for i in snapshot if i != "root" and live(snapshot, i)
                                                          and key(snapshot, i) in keys]))
            if checked is not None:
                results.setdefault(label, checked)
                continue
            eligible = all(stationary(tree.get(i), snapshot.get(i)) or creation(tree, snapshot, i)
                           or deletion(tree, snapshot, i) or moved(tree, snapshot, i) for i in ids)
            claimed = {i: claims(tree, snapshot, i) for i in ids} if eligible else {}  # A tombstone keeps its baseline path.
            if eligible and len(set().union(*claimed.values())) == sum(map(len, claimed.values())):
                # Only stationary edits, known-ID moves and genuinely new/deleted files below unchanged ancestry, with
                # disjoint endpoints across IDs, can be independent; a swap, chain, deletion or creation reusing another
                # ID's endpoint stays one whole-owner component.
                for i in sorted(ids, key=lambda i: path(snapshot, i)):
                    rel = path(snapshot, i)
                    if i in pinned_entries or claimed[i] & pinned_paths:
                        results.setdefault(rel, "fenced")
                        continue
                    results[rel] = outcome(lambda: plan_file(base, state, root, load(state, "baseline.json"), snapshot,
                                                             objects, i, fault))
                continue
            if keys & guarded:
                results.setdefault(label, "fenced")
                continue
            results[label] = outcome(lambda: plan(base, state, root, load(state, "baseline.json"), snapshot, objects, keys, fault))
        return results
    return opened(base, run)


def collect(base):
    def run(state, root, baseline):
        results = {}
        for journal in journals(base):
            if journal["phase"] != "complete":
                continue
            held = os.open(base / "state" / "ops" / journal["id"] / "held", FLAGS)
            try:
                results[journal["id"]] = outcome(lambda: capture(base, held, journal))
            finally:
                os.close(held)
        return results
    return opened(base, run)


def capture(base, held, journal):
    """Capture changed held files as stable edits bound to the pre-install content version."""
    current = scan(held, journal["old_roots"])
    paths = ({n: journal["file"] for n in journal["old_roots"]} if "file" in journal
             else {path(journal["before"], i): i for i in journal["before"]})
    found = []
    for name in sorted(set(current) | set(journal["old"])):
        old, now = journal["old"].get(name), current.get(name)
        if old == now:
            continue
        if not (old and now and old[0] == now[0] == "file" and old[1] == now[1]):
            found.append("held-review")  # New/replaced/missing held material stays retained, uncaptured.
            continue
        data = base64.b64decode(delete.body(held, name, current))
        digest = sha(data)
        keep(base / "state" / "captures", data)
        entry = paths[name]
        request = {"id": f'{journal["id"]}:{entry}:{digest[:16]}', "operations": [
            {"op": "edit", "entry": entry, "expected": journal["before"][entry]["content"], "hash": digest}]}
        requests = os.open(base / "state" / "held-requests", FLAGS)
        try:
            name_json = request["id"].replace(":", "_") + ".json"
            if info(requests, name_json) is None:
                save(requests, name_json, request)
            elif load(requests, name_json) != request:
                raise Stop("frozen-request-changed")
        finally:
            os.close(requests)
        found.append("captured")
    return ",".join(found) or "unchanged"


def observe(base, fault=""):
    """Two stable no-follow inventories per top-level owner; changed file bytes are flushed before any request exists."""
    def run(state, root, baseline):
        tree = baseline["tree"]
        known = shape(tree, [i for i in tree if i != "root" and live(tree, i)])
        reserved, queued = busy(base), waiting(base)
        recorded = {k for record in pending(base) for k in record["owners"]}
        names = sorted(n for n in os.listdir(root) if not excluded(n))  # Top-level exclusions are not owners.
        owners = {}
        for k in sorted({n.lower() for n in names} | {p.split("/")[0].lower() for p in known} | reserved | recorded):
            local = [n for n in names if n.lower() == k]
            if k in reserved:
                owners[k] = {"stop": "journal-reserved"}  # Held/staged absence during a pull is not a local deletion.
                continue
            if len(local) > 1:
                owners[k] = {"stop": "collision-review"}
                continue
            first = "incomplete-scan" if fault == "incomplete-scan" and owners else outcome(lambda: scan(root, local))
            if fault == "changing-scan" and not owners and isinstance(first, dict) and any(i[0] == "file" for i in first.values()):
                with open(base / "atlas" / next(r for r, i in first.items() if i[0] == "file"), "ab") as stream:
                    stream.write(b"!")
            second = first if isinstance(first, str) else outcome(lambda: scan(root, local))
            if isinstance(second, str) or first != second:
                owners[k] = {"stop": second if isinstance(second, str) else "changing-scan"}
                continue
            if k not in queued:
                # Waiting owners are observed only for structural coverage; their newer bytes wait for recovery.
                changed = [r for r, i in sorted(first.items()) if i[0] == "file" and known.get(r) != ["file", i[2]]]
                for r in changed:
                    status = outcome(lambda: keep(base / "state" / "objects", base64.b64decode(delete.body(root, r, first))))
                    if status is not None:
                        owners[k] = {"stop": status}
                        break
                    checkpoint("captured-one", fault)
                if k in owners:
                    continue
            owners[k] = {"scan": strip(first)}
        if sorted(n for n in os.listdir(root) if not excluded(n)) != names:
            return {"*": "changing-scan"}
        return {"owners": owners}
    return opened(base, run)


if __name__ == "__main__":
    action, base = sys.argv[1], Path(sys.argv[2])
    fault = sys.argv[3] if len(sys.argv) > 3 else ""
    if action == "pull":
        message = json.load(sys.stdin)
        print(json.dumps(pull(base, message["tree"], message["objects"], fault)))
    elif action == "observe":
        print(json.dumps(observe(base, fault)))
    elif action == "collect":
        print(json.dumps(collect(base)))
    else:
        raise ValueError("unsupported action")
