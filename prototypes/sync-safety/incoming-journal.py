# THROWAWAY: dependency-scoped whole-subtree incoming journal; tiny ASCII fixtures, one serialized worker.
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
    groups = []
    for i in set(baseline) | set(snapshot):
        if i == "root" or baseline.get(i) == snapshot.get(i):
            continue
        # Connect an entry's old and new top-level owner; equal case-folded names are the same owner.
        merged = {key(tree, i) for tree in (baseline, snapshot) if live(tree, i)}
        for group in [g for g in groups if g & merged]:
            merged |= group
            groups.remove(group)
        if merged:
            groups.append(merged)
    return sorted(groups, key=sorted)


def validate(snapshot, ids):
    siblings = set()
    for i in ids:
        entry = snapshot[i]
        name = entry["name"]
        if not NAME.fullmatch(name) or name in [".", ".."] or excluded(name):
            raise Stop("unsupported-name")
        if entry["kind"] not in ["file", "dir"] or (entry["kind"] == "file" and not DIGEST.fullmatch(entry["hash"] or "")):
            raise Stop("unsupported-kind")
        if entry["parent"] != "root" and (not live(snapshot, entry["parent"]) or snapshot[entry["parent"]]["kind"] != "dir"):
            raise Stop("unsupported-tree")
        if (entry["parent"], name.lower()) in siblings:
            raise Stop("collision-review")
        siblings.add((entry["parent"], name.lower()))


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
        data = (Path(objects) / snapshot[i]["hash"]).read_bytes()
        if sha(data) != snapshot[i]["hash"]:
            raise Stop("incoming-hash-review")
        with open(target, "xb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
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
    journal = {"id": op, "keys": sorted(keys), "before": before,
               "after": {i: snapshot.get(i) for i in sorted(set(before) | set(new))},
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
        # Touched baseline entries must still be this operation's before values; only its own merge may leave after values.
        baseline = load(state, "baseline.json")
        touched = journal["after"]
        current = {i: baseline["tree"].get(i) for i in touched}
        if current != {i: journal["before"].get(i) for i in touched} and not (
                journal["phase"] == "published" and current == touched):
            raise Stop("baseline-review")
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
                current = info(root, name)
                if current is not None and identity(current) == journal["new"][name][1]:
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
                current = info(root, name)
                if current is None or identity(current) != journal["new"][name][1]:
                    raise Stop("destination-review")
                if any(n != name and n.lower() == name.lower() for n in os.listdir(root)):
                    raise Stop("occupied")
            os.fsync(root)
            os.fsync(staged)
            journal["phase"] = "published"
            save(op, "journal.json", journal)
            checkpoint("published", fault)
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
    finally:
        for fd in [staged, held, op]:
            os.close(fd)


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
        with os.fdopen(os.open("config.json", os.O_RDONLY | os.O_NOFOLLOW, dir_fd=state), "rb") as stream:
            if sha(stream.read()) != baseline["policy"]:
                return {"*": "config-review"}
        return fn(state, root, baseline)
    finally:
        if root is not None:
            os.close(root)
        os.close(state)


def pull(base, snapshot, objects, fault=""):
    def run(state, root, baseline):
        results, fenced = {}, set()
        for journal in journals(base):
            if journal["phase"] in ["complete", "cancelled"]:
                continue
            status = outcome(lambda: advance(base, state, root, journal, fault))
            results[",".join(journal["keys"])] = status
            if status != "completed":
                fenced |= set(journal["keys"])
        baseline = load(state, "baseline.json")
        for record in pending(base):
            # A frozen request fences every owner it touches, whether its outcome is unknown, conflicted or unsettled.
            fenced |= set(record["owners"])
        groups = outcome(lambda: components(baseline["tree"], snapshot))
        if isinstance(groups, str):
            return {**results, "*": groups}
        for keys in groups:
            label = ",".join(sorted(keys))
            if keys & fenced:
                results.setdefault(label, "fenced")  # Keep an active journal's own stop reason for the same owners.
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
    paths = {path(journal["before"], i): i for i in journal["before"]}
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
