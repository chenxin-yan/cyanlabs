# THROWAWAY: one reviewed two-leaf deletion; no hub admission or general reconciliation.
import base64
from contextlib import contextmanager
import importlib
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import signal
import stat
import subprocess
import sys
import tempfile

native = importlib.import_module("directory-apply")
FLAGS, Stop = native.FLAGS, native.Stop
identity, info, save, load, checkpoint = native.identity, native.info, native.save, native.load, native.checkpoint
NODE = os.environ.get("SYNC_PROTOTYPE_NODE", "node")
BRIDGE = """
const [module, root, completedAt, now, body, fault] = process.argv.slice(1);
const { retain, sweep } = await import(module);
retain(root, Number(completedAt), 10, Buffer.from(body, 'base64'), 'deleted');
console.log(sweep(root, Number(now), fault));
"""


def scan(fd):
    current = info(fd, "Project")
    if current is None:
        return {}
    child = os.open("Project", FLAGS, dir_fd=fd)
    try:
        if identity(os.fstat(child)) != identity(current):
            raise Stop("changed-identity")
        return {"Project": ["dir", identity(current)],
                **native.inventory(child, "Project/", stop_at_exclusions=True)}
    finally:
        os.close(child)


@contextmanager
def parent(root, rel, tree):
    fd = os.dup(root)
    try:
        for part_index, part in enumerate(rel.split("/")[:-1]):
            child = os.open(part, FLAGS, dir_fd=fd)
            os.close(fd)
            fd = child
            name = "/".join(rel.split("/")[:part_index + 1])
            if identity(os.fstat(fd)) != tree[name][1]:
                raise Stop("ancestor-review")
        yield fd, rel.split("/")[-1]
    finally:
        os.close(fd)


def body(root, rel, tree):
    with parent(root, rel, tree) as (fd, name):
        child = os.open(name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=fd)
        with os.fdopen(child, "rb") as stream:
            before = os.fstat(stream.fileno())
            data = stream.read()
            after = os.fstat(stream.fileno())
        if (identity(before) != tree[rel][1] or not stat.S_ISREG(before.st_mode) or
            (before.st_size, before.st_mtime_ns, before.st_ctime_ns) !=
                (after.st_size, after.st_mtime_ns, after.st_ctime_ns) or
            hashlib.sha256(data).hexdigest() != tree[rel][2]):
            raise Stop("changed-tree")
        return base64.b64encode(data).decode()


def remaining(root, plan):
    removed = {entry["path"] for entry in plan["files"] if entry["phase"] == "held"}
    removed.update(name for name, phase in plan["directories"].items() if phase == "removed")
    expected = {name: value for name, value in plan["tree"].items() if name not in removed}
    if scan(root) != expected:
        raise Stop("changed-tree")


def collect(base, state, plan, now, fault):
    if plan["phase"] != "complete":
        return "pinned-delete-recovery"
    results = []
    box = load(state, "outbox.json")
    for entry in plan["files"]:
        slot = base / "state" / entry["id"]
        if (slot / "held").exists() and identity((slot / "held").lstat()) != plan["tree"][entry["path"]][1]:
            raise Stop("held-identity-review")
        result = subprocess.run([NODE, "--input-type=module", "-e", BRIDGE,
            Path(__file__).with_name("retirement.mjs").as_uri(), str(slot), str(plan["completedAt"]),
            str(now), entry["body"], fault], capture_output=True, text=True)
        if result.returncode == -signal.SIGKILL:
            os.kill(os.getpid(), signal.SIGKILL)
        if result.returncode:
            raise RuntimeError(result.stderr)
        results.append(result.stdout.strip())
        checkpoint("snapshot-handoff", fault)
        ledger = json.loads((slot / "retirement.json").read_text())
        for capture in ledger["captures"]:
            if capture["kind"] == "baseline":
                continue
            data = (slot / "captures" / capture["hash"]).read_bytes()
            assert hashlib.sha256(data).hexdigest() == capture["hash"], "candidate hash mismatch"
            candidate = {"id": f'{plan["operation"]}:{entry["id"]}:{capture["id"]}', "path": entry["path"],
                         "entry": entry["entry"], "expected": entry["expected"], "body": base64.b64encode(data).decode()}
            prior = next((item for item in box if item["id"] == candidate["id"]), None)
            if prior is None:
                box.append(candidate)
            else:
                assert prior == candidate, "frozen request changed"
        save(state, "outbox.json", box)
        checkpoint("outbox-handoff", fault)
    return ",".join(results)


def apply(base, action="apply", now=0, fault=""):
    if not base.name.startswith("os-sync-PROTOTYPE-tree-delete-"):
        raise ValueError("not a prototype fixture")
    state = os.open(base / "state", FLAGS)
    root = None
    try:
        if info(state, "baseline.json") is None:
            return "baseline-review"
        baseline = load(state, "baseline.json")
        root = os.open(base / "atlas", FLAGS)
        if identity(os.fstat(root)) != baseline["root"]:
            return "root-review"
        if info(state, "recovery-pin") is not None:
            return "pinned-recovery"
        if info(state, "intent.json") is None:
            if action == "collect":
                return "pinned-delete-recovery"
            if load(state, "outbox.json"):
                return "pending-review"
            review = load(state, "reviewed.json")
            if baseline != review["before"]:
                return "baseline-review"
            if info(state, "delivery.json") is None:
                return "admission-pending"
            delivery = load(state, "delivery.json")
            if delivery["id"] != review["operation"] or delivery["generation"] <= baseline["revision"]:
                return "admission-review"
            reviewed = review["tree"]
            if scan(root) != reviewed:
                return "changed-tree"
            # ponytail: inline bytes for two tiny leaves; use bounded object staging for real trees.
            files = [{"id": f"file-{index}", "path": name, "body": body(root, name, reviewed), "phase": "planned",
                      **review["entries"][name]}
                     for index, name in enumerate(name for name, item in reviewed.items() if item[0] == "file")]
            plan = {"before": baseline, "tree": reviewed, "files": files,
                    "operation": review["operation"], "generation": delivery["generation"],
                    "directories": {name: "planned" for name, item in reviewed.items() if item[0] == "dir"},
                    "phase": "prepared"}
            save(state, "intent.json", plan)
        plan = load(state, "intent.json")
        after = {**plan["before"], "revision": plan["generation"], "path": None}
        if (baseline not in [plan["before"], after] or
            (baseline == after and plan["phase"] not in ["applied", "complete"])):
            return "baseline-review"
        if action == "collect":
            if baseline != after:
                return "pinned-delete-recovery"
            return collect(base, state, plan, now, fault)
        if plan["phase"] == "complete":
            return "deleted" if baseline == after else "baseline-review"
        checkpoint("prepared", fault)
        if plan["phase"] == "prepared":
            for entry in plan["files"]:
                slot = base / "state" / entry["id"]
                slot.mkdir(exist_ok=True)
                os.fsync(state)
                held = slot / "held"
                if entry["phase"] == "displacing" and held.exists():
                    if identity(held.lstat()) != plan["tree"][entry["path"]][1]:
                        return "held-identity-review"
                    with parent(root, entry["path"], plan["tree"]) as (fd, _):
                        os.fsync(fd)
                    target = os.open(slot, FLAGS)
                    try:
                        os.fsync(target)
                    finally:
                        os.close(target)
                    entry["phase"] = "held"
                    save(state, "intent.json", plan)
                if entry["phase"] == "held":
                    if not held.exists() or identity(held.lstat()) != plan["tree"][entry["path"]][1]:
                        return "held-identity-review"
                    continue
                remaining(root, plan)
                entry["phase"] = "displacing"
                save(state, "intent.json", plan)
                checkpoint("leaf-intent", fault)
                target = os.open(slot, FLAGS)
                try:
                    with parent(root, entry["path"], plan["tree"]) as (fd, name):
                        native.exclusive(fd, name, target, "held")
                finally:
                    os.close(target)
                checkpoint("leaf-displaced", fault)
                if identity(held.lstat()) != plan["tree"][entry["path"]][1]:
                    return "held-identity-review"
                entry["phase"] = "held"
                save(state, "intent.json", plan)
                checkpoint("leaf-recorded", fault)
            for name in sorted(plan["directories"], key=lambda value: (-value.count("/"), value)):
                phase = plan["directories"][name]
                if phase == "removed":
                    continue
                with parent(root, name, plan["tree"]) as (fd, leaf):
                    current = info(fd, leaf)
                    if current is None and phase == "removing":
                        os.fsync(fd)
                    else:
                        if current is None or identity(current) != plan["tree"][name][1]:
                            return "directory-review"
                        remaining(root, plan)
                        plan["directories"][name] = "removing"
                        save(state, "intent.json", plan)
                        checkpoint("directory-intent", fault)
                        if fault == "git-at-rmdir":
                            (base / "atlas" / name / ".git").mkdir()
                            (base / "atlas" / name / ".git" / "sentinel").write_text("local Git")
                        os.rmdir(leaf, dir_fd=fd)
                        os.fsync(fd)
                        checkpoint("directory-removed", fault)
                plan["directories"][name] = "removed"
                save(state, "intent.json", plan)
            plan["phase"] = "applied"
            save(state, "intent.json", plan)
        if plan["phase"] != "applied":
            return "phase-review"
        save(state, "baseline.json", after)
        checkpoint("baseline", fault)
        plan.update(phase="complete", completedAt=now)
        save(state, "intent.json", plan)
        checkpoint("complete", fault)
        return "deleted"
    except Stop as error:
        return str(error)
    except OSError as error:
        return "nonempty-review" if error.errno == native.errno.ENOTEMPTY else f"io-review:{error.errno}"
    finally:
        if root is not None:
            os.close(root)
        os.close(state)


def fixture():
    base = Path(tempfile.mkdtemp(prefix="os-sync-PROTOTYPE-tree-delete-"))
    (base / "atlas" / "Project" / "nested").mkdir(parents=True)
    (base / "state").mkdir(mode=0o700)
    (base / "atlas" / "Project" / "a.md").write_bytes(b"base-a")
    (base / "atlas" / "Project" / "nested" / "b.md").write_bytes(b"base-b")
    root, state = os.open(base / "atlas", FLAGS), os.open(base / "state", FLAGS)
    try:
        baseline = {"root": identity(os.fstat(root)), "revision": 7, "path": "Project"}
        save(state, "baseline.json", baseline)
        save(state, "reviewed.json", {"before": baseline, "tree": scan(root), "operation": "tree-delete",
             "entries": {"Project/a.md": {"entry": "note", "expected": 7},
                         "Project/nested/b.md": {"entry": "duplicate", "expected": 7}}})
        save(state, "delivery.json", {"id": "tree-delete", "generation": 8})
        save(state, "outbox.json", [])
    finally:
        os.close(root)
        os.close(state)
    return base


def worker(base, action="apply", now=0, fault="", crash=False, fail=False):
    result = subprocess.run([sys.executable, "-B", __file__, "--worker", str(base), action, str(now), fault],
                            capture_output=True, text=True)
    if fail:
        assert result.returncode != 0, result.stdout
        return result.stderr
    assert result.returncode == (-signal.SIGKILL if crash else 0), (result.stdout, result.stderr)
    return result.stdout.strip()


def harness():
    fixtures = []
    def make():
        base = fixture()
        fixtures.append(base)
        return base
    def ledger(base, name="intent.json"):
        return json.loads((base / "state" / name).read_text())
    def passed(message):
        print("PASS " + message, flush=True)
    print(json.dumps({"python": platform.python_version(), "platform": sys.platform, "kernel": platform.release(),
          "node": subprocess.check_output([NODE, "--version"], text=True).strip(), "grace": "10 injected units"}), flush=True)
    try:
        for fault in ["prepared", "leaf-intent", "leaf-displaced", "leaf-recorded", "directory-intent",
                      "directory-removed", "baseline", "complete"]:
            base = make()
            worker(base, fault=fault, crash=True)
            if fault != "complete":
                assert worker(base, "collect", 100) == "pinned-delete-recovery", "partial deletion must pin originals"
            assert worker(base, now=0 if fault == "complete" else 20) == "deleted"
            completed = ledger(base)["completedAt"]
            assert worker(base, "collect", completed) == "waiting,waiting"
            assert worker(base, "collect", completed + 10) == "retired,retired"
            assert [base64.b64decode(entry["body"]) for entry in ledger(base)["files"]] == [b"base-a", b"base-b"]
            (base / "atlas" / "Project").mkdir()
            (base / "atlas" / "Project" / "new.md").write_text("new occupant")
            assert worker(base) == "deleted"
            assert (base / "atlas" / "Project" / "new.md").read_text() == "new occupant"
            passed(f"{fault}: restart, completion-fenced grace, frozen originals and non-destructive replay")
        for excluded in [".git", ".DS_Store", "._resource"]:
            base = make()
            (base / "atlas" / "Project" / excluded).write_text("excluded")
            assert worker(base) == "excluded-review"
            assert not (base / "state" / "intent.json").exists()
            assert (base / "atlas" / "Project" / "a.md").read_bytes() == b"base-a"
            passed(f"known {excluded}: stop before displacement")
        base = make()
        assert worker(base, fault="git-at-rmdir") == "nonempty-review", "empty-only removal must preserve late Git"
        assert worker(base) == "excluded-review"
        assert worker(base, "collect", 1000) == "pinned-delete-recovery", "partial deletion must pin originals"
        assert ledger(base, "baseline.json")["revision"] == 7
        assert (base / "atlas" / "Project" / "nested" / ".git" / "sentinel").read_text() == "local Git"
        assert (base / "state" / "file-0" / "held").read_bytes() == b"base-a"
        passed("late Git after the last check: empty-only removal stops, partial delivery stays pinned")
        for change in ["late-git", "late-child", "late-dirty"]:
            base = make()
            worker(base, fault="leaf-displaced", crash=True)
            project = base / "atlas" / "Project"
            if change == "late-git":
                (project / ".git").mkdir()
                (project / ".git" / "sentinel").write_text("local Git")
            elif change == "late-child":
                (project / "new.md").write_text("new child")
            else:
                (project / "nested" / "b.md").write_text("changed descendant")
            assert worker(base) == ("excluded-review" if change == "late-git" else "changed-tree")
            assert not (base / "state" / "file-1" / "held").exists()
            assert (base / "state" / "file-0" / "held").read_bytes() == b"base-a"
            assert worker(base, "collect", 1000) == "pinned-delete-recovery"
            assert ledger(base, "baseline.json")["revision"] == 7
            passed(f"{change}: partial application preserves the remainder and cannot complete or retire")
        for change in ["dirty", "new-child", "symlink", "pending", "baseline", "advanced-baseline", "root", "pin"]:
            base = make()
            project = base / "atlas" / "Project"
            if change == "dirty":
                (project / "a.md").write_bytes(b"dirty!")
            elif change == "new-child":
                (project / "new.md").write_text("new")
            elif change == "symlink":
                (project / "a.md").unlink()
                (project / "a.md").symlink_to("nested/b.md")
            elif change == "pending":
                (base / "state" / "outbox.json").write_text('[{"id":"frozen-pending","body":"saved"}]')
            elif change == "baseline":
                (base / "state" / "baseline.json").unlink()
            elif change == "advanced-baseline":
                baseline = ledger(base, "baseline.json")
                baseline["revision"] = 8
                (base / "state" / "baseline.json").write_text(json.dumps(baseline))
            elif change == "root":
                (base / "atlas").rename(base / "old-atlas")
                (base / "atlas").mkdir()
            else:
                (base / "state" / "recovery-pin").touch()
            expected = {"dirty": "changed-tree", "new-child": "changed-tree", "symlink": "unsupported-kind",
                        "pending": "pending-review", "baseline": "baseline-review", "advanced-baseline": "baseline-review",
                        "root": "root-review", "pin": "pinned-recovery"}
            assert worker(base) == expected[change]
            assert not (base / "state" / "intent.json").exists()
            passed(f"{change}: refuse before mutation rather than infer deletion or discard work")
        base = make()
        worker(base, fault="leaf-displaced", crash=True)
        (base / "atlas" / "Project" / "a.md").write_text("replacement")
        assert worker(base) == "changed-tree"
        assert (base / "state" / "file-0" / "held").read_bytes() == b"base-a"
        assert (base / "atlas" / "Project" / "a.md").read_text() == "replacement"
        assert worker(base, "collect", 1000) == "pinned-delete-recovery"
        passed("recreated leaf after displacement is never taken as a retry's original")
        for fault in ["snapshot-handoff", "outbox-handoff", "capture-recorded", "retirement-intent", "unlinked"]:
            base = make()
            fd = os.open(base / "atlas" / "Project" / "a.md", os.O_RDWR)
            try:
                assert worker(base) == "deleted"
                os.write(fd, b"edit-a")
                os.fsync(fd)
                if fault in ["retirement-intent", "unlinked"]:
                    assert worker(base, "collect", 1) == "captured,waiting"
                    clock = 11
                else:
                    clock = 1
                worker(base, "collect", clock, fault, crash=True)
                worker(base, "collect", clock)
                frozen = ledger(base, "outbox.json")
                assert len(frozen) == 1 and frozen[0]["expected"] == 7, "late edit must keep pre-delete revision"
                assert base64.b64decode(frozen[0]["body"]) == b"edit-a"
                assert worker(base, "collect", 21) == "retired,retired"
                assert ledger(base, "outbox.json") == frozen
                assert worker(base) == "deleted"
                passed(f"{fault}: late descriptor edit, frozen old-base candidate and exactly-once handoff survive restart")
            finally:
                os.close(fd)
        base = make()
        descriptor = os.open(base / "atlas" / "Project" / "a.md", os.O_RDWR)
        try:
            worker(base, fault="leaf-displaced", crash=True)
            os.write(descriptor, b"edit-a")
            os.fsync(descriptor)
            assert worker(base, now=20) == "deleted"
            (base / "state" / "file-1" / "held").write_bytes(b"\xff\x00late")
            assert worker(base, "collect", 20) == "captured,captured"
            first = ledger(base, "outbox.json")
            assert len({item["id"] for item in first}) == 2
            assert [base64.b64decode(item["body"]) for item in first] == [b"edit-a", b"\xff\x00late"]
            os.pwrite(descriptor, b"late-a", 0)
            os.fsync(descriptor)
            assert worker(base, "collect", 25) == "captured,waiting"
            assert ledger(base, "outbox.json")[:2] == first
            assert worker(base, "collect", 30) == "waiting,retired"
            assert worker(base, "collect", 35) == "retired,retired"
            assert all(item["expected"] == 7 for item in ledger(base, "outbox.json"))
            passed("two leaves have separate stable capture IDs; binary bytes survive and only changed originals reset grace")
        finally:
            os.close(descriptor)
        base = make()
        worker(base, fault="leaf-displaced", crash=True)
        (base / "state" / "baseline.json").unlink()
        assert worker(base) == worker(base, "collect", 1000) == "baseline-review"
        assert (base / "state" / "file-0" / "held").read_bytes() == b"base-a"
        passed("baseline loss during partial deletion preserves originals and never reconstructs comparison state")
        base = make()
        assert worker(base) == "deleted"
        assert worker(base, "collect", 0) == "waiting,waiting"
        (base / "state" / "file-0" / "held").write_bytes(b"edit-a")
        error = worker(base, "collect", 1, "capture-capacity", fail=True)
        assert "ENOSPC" in error and (base / "state" / "file-0" / "held").read_bytes() == b"edit-a"
        assert worker(base, "collect", 1) == "captured,waiting"
        candidate = json.loads((base / "state" / "file-0" / "retirement.json").read_text())["observedHash"]
        (base / "state" / "file-0" / "captures" / candidate).write_bytes(b"bad")
        assert "capture hash mismatch" in worker(base, "collect", 11, fail=True)
        assert (base / "state" / "file-0" / "held").exists()
        passed("capture capacity and recorded-candidate corruption block reclamation without losing originals")
        print("PASS bounded nonempty deletion only; hub admission, arbitrary trees, live Git and power loss remain open", flush=True)
    finally:
        for base in fixtures:
            shutil.rmtree(base)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--worker":
        print(apply(Path(sys.argv[2]), sys.argv[3], int(sys.argv[4]), sys.argv[5]))
    else:
        harness()
