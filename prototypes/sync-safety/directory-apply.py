# THROWAWAY: same-filesystem, one reviewed directory; not a recursive-delete or Sync engine.
import ctypes
import errno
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

FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
LIBC = ctypes.CDLL(None, use_errno=True)
RENAME = getattr(LIBC, "renameatx_np" if sys.platform == "darwin" else "renameat2")
RENAME.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
RENAME.restype = ctypes.c_int
# Public platform ABI constants; sources and unsupported-filesystem boundary are in directory-apply.md.
EXCLUSIVE = 4 if sys.platform == "darwin" else 1
GIT_ENV = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
GIT_ENV.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
               GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0")


class Stop(Exception):
    pass


def identity(s):
    return [s.st_dev, s.st_ino]


def info(fd, name):
    try:
        return os.stat(name, dir_fd=fd, follow_symlinks=False)
    except FileNotFoundError:
        return None


def exclusive(src, name, dst, target):
    if RENAME(src, os.fsencode(name), dst, os.fsencode(target), EXCLUSIVE):
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code))
    os.fsync(src)
    os.fsync(dst)


def save(fd, name, value):
    out = os.open(name + ".next", os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600, dir_fd=fd)
    with os.fdopen(out, "w") as stream:
        json.dump(value, stream, sort_keys=True)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(name + ".next", name, src_dir_fd=fd, dst_dir_fd=fd)
    os.fsync(fd)


def load(fd, name):
    with os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=fd)) as stream:
        return json.load(stream)


def checkpoint(point, fault):
    if fault == point:
        os.kill(os.getpid(), signal.SIGKILL)


def inventory(fd, prefix="", stop_at_exclusions=False):
    result = {}
    for name in sorted(os.listdir(fd)):
        if stop_at_exclusions and (name.lower() in [".git", ".ds_store"] or name.startswith("._")):
            raise Stop("excluded-review")
        s = os.stat(name, dir_fd=fd, follow_symlinks=False)
        rel = prefix + name
        if stat.S_ISDIR(s.st_mode):
            child = os.open(name, FLAGS, dir_fd=fd)
            try:
                if identity(os.fstat(child)) != identity(s):
                    raise Stop("changed-identity")
                result[rel] = ["dir", identity(s)]
                result.update(inventory(child, rel + "/", stop_at_exclusions))
            finally:
                os.close(child)
        elif stat.S_ISREG(s.st_mode):
            child = os.open(name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=fd)
            with os.fdopen(child, "rb") as stream:
                before = os.fstat(stream.fileno())
                body = stream.read()
                after = os.fstat(stream.fileno())
            if (identity(s) != identity(before) or
                (before.st_size, before.st_mtime_ns, before.st_ctime_ns) !=
                    (after.st_size, after.st_mtime_ns, after.st_ctime_ns)):
                raise Stop("changing-scan")
            result[rel] = ["file", identity(s), hashlib.sha256(body).hexdigest()]
            if rel.lower().endswith(".git/config"):
                result[rel].append(body.decode("utf-8"))
        else:
            raise Stop("unsupported-kind")
    return result


def check_git(tree):
    for name, item in tree.items():
        if name.split("/")[-1].lower() != ".git":
            continue
        if item[0] != "dir":
            raise Stop("git-topology-review")
        if any(name + "/" + p in tree for p in ["worktrees", "modules", "commondir", "objects/info/alternates"]):
            raise Stop("git-topology-review")
        config_item = tree.get(name + "/config")
        if not config_item or len(config_item) != 4:
            raise Stop("git-topology-review")
        # Parse bytes already read through no-follow descriptors, not a newly resolved live path.
        config = subprocess.run(["git", "config", "--file", "-", "--no-includes", "--list"],
                                input=config_item[3], env=GIT_ENV, capture_output=True, text=True, check=True).stdout
        allowed = {"core.repositoryformatversion", "core.filemode", "core.bare", "core.logallrefupdates",
                   "core.ignorecase", "core.precomposeunicode"}
        if any(line.split("=", 1)[0] not in allowed for line in config.splitlines()):
            raise Stop("git-topology-review")


def apply(base, fault=""):
    # No caller-selected Atlas path: worker only operates inside the harness's private fixture.
    if not base.name.startswith("os-sync-PROTOTYPE-dirapply-"):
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
        if info(state, "intent.json") is None:
            if info(state, "recovery-pin") is not None:
                return "pinned-recovery"
            reviewed = load(state, "reviewed.json")
            plan = {**reviewed, "before": baseline, "phase": "prepared"}
            if reviewed["operation"] not in ["move", "delete"] or reviewed["source"] != "Project" or reviewed["target"] not in ["Moved", "project"]:
                return "unsupported-plan"
            source = info(root, plan["source"])
            if source is None or not stat.S_ISDIR(source.st_mode) or identity(source) != plan["entry"]:
                return "source-review"
            save(state, "intent.json", plan)
        plan = load(state, "intent.json")
        after = {**plan["before"], "revision": plan["before"]["revision"] + 1,
                 "path": plan["target"] if plan["operation"] == "move" else None}
        if baseline not in [plan["before"], after]:
            return "baseline-review"
        if plan["phase"] == "complete":
            return "completed"
        if info(state, "recovery-pin") is not None:
            return "pinned-recovery"
        checkpoint("prepared", fault)
        if plan["phase"] == "prepared":
            held = info(state, "held")
            if held is None:
                if plan["operation"] == "move" and any(n != plan["source"] and n.lower() == plan["target"].lower() for n in os.listdir(root)):
                    return "occupied"
                source = info(root, plan["source"])
                if source is None or not stat.S_ISDIR(source.st_mode) or identity(source) != plan["entry"]:
                    return "source-review"
                child = os.open(plan["source"], FLAGS, dir_fd=root)
                try:
                    current = inventory(child)
                    if current != plan["tree"]:
                        return "changed-tree"
                    if plan["operation"] == "delete" and current:
                        return "nonempty-review"
                    check_git(current)
                finally:
                    os.close(child)
                exclusive(root, plan["source"], state, "held")
                checkpoint("displaced", fault)
                held = info(state, "held")
            if not stat.S_ISDIR(held.st_mode) or identity(held) != plan["entry"]:
                return "held-identity-review"
            plan["phase"] = "held"
            save(state, "intent.json", plan)
        checkpoint("held", fault)
        if plan["phase"] in ["held", "remove-intent"]:
            held = info(state, "held")
            if held is not None:
                if not stat.S_ISDIR(held.st_mode) or identity(held) != plan["entry"]:
                    return "held-identity-review"
                child = os.open("held", FLAGS, dir_fd=state)
                try:
                    current = inventory(child)
                    if current != plan["tree"]:
                        return "changed-held-tree"
                    check_git(current)
                finally:
                    os.close(child)
                if plan["operation"] == "move":
                    # Catch observed ASCII aliases too; the native flag protects the exact destination atomically.
                    if any(n.lower() == plan["target"].lower() for n in os.listdir(root)):
                        return "occupied"
                    if fault == "occupy-at-publish":
                        os.mkdir(plan["target"], dir_fd=root)
                    exclusive(state, "held", root, plan["target"])
                else:
                    if current:
                        return "nonempty-review"
                    plan["phase"] = "remove-intent"
                    save(state, "intent.json", plan)
                    checkpoint("remove-intent", fault)
                    if fault == "git-at-rmdir":
                        os.mkdir(base / "state" / "held" / ".git")
                        (base / "state" / "held" / ".git" / "sentinel").write_text("local Git")
                    os.rmdir("held", dir_fd=state)
                    os.fsync(state)
                checkpoint("applied", fault)
            if plan["operation"] == "move":
                target = info(root, plan["target"])
                if target is None or not stat.S_ISDIR(target.st_mode) or identity(target) != plan["entry"]:
                    return "destination-review"
                if any(n != plan["target"] and n.lower() == plan["target"].lower() for n in os.listdir(root)):
                    return "occupied"
            elif held is None and plan["phase"] != "remove-intent":
                return "missing-held-review"
            plan["phase"] = "applied"
            save(state, "intent.json", plan)
        if plan["phase"] != "applied":
            return "phase-review"
        # Recovery must flush both parents even if the prior process died inside exclusive().
        os.fsync(root)
        os.fsync(state)
        save(state, "baseline.json", after)
        checkpoint("baseline", fault)
        plan["phase"] = "complete"
        save(state, "intent.json", plan)
        checkpoint("complete", fault)
        return "completed"
    except Stop as error:
        return str(error)
    except OSError as error:
        if error.errno == errno.EEXIST:
            return "occupied"
        if error.errno == errno.ENOTEMPTY:
            return "nonempty-review"
        return f"io-review:{error.errno}"
    finally:
        if root is not None:
            os.close(root)
        os.close(state)


def git(directory, *args, check=True):
    return subprocess.run(["git", "-C", str(directory), *args], env=GIT_ENV, capture_output=True, text=True, check=check)


def fixture(operation="move", target="Moved", repository=False):
    base = Path(tempfile.mkdtemp(prefix="os-sync-PROTOTYPE-dirapply-"))
    (base / "atlas" / "Project").mkdir(parents=True)
    (base / "state").mkdir(mode=0o700)
    project = base / "atlas" / "Project"
    if repository:
        git(project, "init", "--quiet", "--template=", "--initial-branch=main")
        (project / "note.md").write_text("committed")
        git(project, "add", "note.md")
        git(project, "-c", "user.name=Prototype", "-c", "user.email=prototype@example.invalid",
            "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "synthetic seed")
        (project / "note.md").write_text("working edit")
        (project / "staged.md").write_text("staged edit")
        git(project, "add", "staged.md")
        (project / "untracked.md").write_text("untracked edit")
    refresh(base, operation, target)
    return base


def refresh(base, operation="move", target="Moved"):
    root = os.open(base / "atlas", FLAGS)
    state = os.open(base / "state", FLAGS)
    project = os.open("Project", FLAGS, dir_fd=root)
    try:
        save(state, "baseline.json", {"root": identity(os.fstat(root)), "path": "Project", "revision": 1})
        save(state, "reviewed.json", {"operation": operation, "source": "Project", "target": target,
             "entry": identity(os.fstat(project)), "tree": inventory(project)})
    finally:
        for fd in [project, state, root]:
            os.close(fd)


def worker(base, fault="", crash=False):
    result = subprocess.run([sys.executable, __file__, "--worker", str(base), fault], capture_output=True, text=True)
    assert result.returncode == (-signal.SIGKILL if crash else 0), (result.stdout, result.stderr)
    return result.stdout.strip()


def harness():
    fixtures = []
    def make(*args, **kwargs):
        base = fixture(*args, **kwargs)
        fixtures.append(base)
        return base
    def passed(message):
        print("PASS " + message, flush=True)
    print(json.dumps({"python": platform.python_version(), "platform": sys.platform, "kernel": platform.release(),
          "git": git(Path.cwd(), "--version").stdout.strip(), "native": RENAME.__name__}), flush=True)
    try:
        for target in ["Moved", "project"]:
            for fault in ["prepared", "displaced", "held", "applied", "baseline", "complete"]:
                base = make(target=target, repository=True)
                project = base / "atlas" / "Project"
                status = git(project, "status", "--porcelain").stdout
                original = json.loads((base / "state" / "reviewed.json").read_text())["tree"]
                worker(base, fault, crash=True)
                assert worker(base) == "completed"
                moved = base / "atlas" / target
                fd = os.open(moved, FLAGS)
                try:
                    assert inventory(fd) == original
                finally:
                    os.close(fd)
                assert git(moved, "status", "--porcelain").stdout == status
                assert git(moved, "show", "HEAD:note.md").stdout == "committed"
                (moved / "note.md").write_text("newer after completion")
                assert worker(base) == "completed"
                assert (moved / "note.md").read_text() == "newer after completion"
                assert json.loads((base / "state" / "baseline.json").read_text())["revision"] == 2
                passed(f"move to {target}, {fault}: SIGKILL/restart preserves Git bytes/status and receipt replay leaves later saves alone")
        for fault in ["prepared", "displaced", "held", "remove-intent", "applied", "baseline", "complete"]:
            base = make(operation="delete")
            worker(base, fault, crash=True)
            assert worker(base) == "completed"
            assert not (base / "atlas" / "Project").exists()
            (base / "atlas" / "Project").mkdir()
            (base / "atlas" / "Project" / "new.md").write_text("new identity")
            assert worker(base) == "completed"
            assert (base / "atlas" / "Project" / "new.md").read_text() == "new identity"
            passed(f"empty delete, {fault}: restart finishes once; recreated source is not deleted by receipt replay")
        base = make(repository=True)
        (base / "atlas" / "Moved").mkdir()
        assert worker(base) == "occupied"
        assert (base / "atlas" / "Project" / ".git" / "HEAD").is_file()
        assert not (base / "state" / "held").exists()
        passed("already occupied destination stops before displacing the source")
        base = make(repository=True)
        assert worker(base, "occupy-at-publish") == "occupied", "no-clobber must reject an occupied empty directory"
        assert (base / "atlas" / "Moved").is_dir()
        assert (base / "state" / "held" / ".git" / "HEAD").is_file()
        passed("destination appears after last check: native exclusive rename stops without replacing its directory")
        base = make(operation="delete")
        assert worker(base, "git-at-rmdir") == "nonempty-review", "empty-only removal must preserve late Git metadata"
        assert (base / "state" / "held" / ".git" / "sentinel").read_text() == "local Git"
        assert worker(base) == "changed-held-tree"
        assert json.loads((base / "state" / "baseline.json").read_text())["revision"] == 1
        passed("late .git at rmdir survives; restart remains incomplete and baseline does not advance")
        for kind in ["documents", "git"]:
            base = make(operation="delete", repository=kind == "git")
            if kind == "documents":
                (base / "atlas" / "Project" / "note.md").write_text("included")
                refresh(base, "delete")
            assert worker(base) == "nonempty-review"
            assert (base / "atlas" / "Project").is_dir()
            passed(f"nonempty deletion ({kind}) stops before displacement; no recursive deletion is attempted")
        for changed in ["root", "source", "baseline", "pin", "symlink", "descendant", "gitfile"]:
            base = make()
            if changed in ["root", "source"]:
                victim = base / "atlas" if changed == "root" else base / "atlas" / "Project"
                victim.rename(base / "saved-original")
                victim.mkdir()
            elif changed == "baseline":
                (base / "state" / "baseline.json").unlink()
            elif changed == "pin":
                (base / "state" / "recovery-pin").touch()
            elif changed == "symlink":
                (base / "atlas" / "Project" / "escape").symlink_to(base / "state", target_is_directory=True)
            elif changed == "descendant":
                (base / "atlas" / "Project" / "new.md").write_text("late")
            else:
                (base / "atlas" / "Project" / ".git").write_text("gitdir: elsewhere")
                refresh(base)
            expected = {"root": "root-review", "source": "source-review", "baseline": "baseline-review", "pin": "pinned-recovery",
                        "symlink": "unsupported-kind", "descendant": "changed-tree", "gitfile": "git-topology-review"}[changed]
            assert worker(base) == expected
            assert not (base / "atlas" / "Moved").exists()
            passed(f"{changed}: refuse rather than infer identity, follow links or reconstruct missing state")
        for target in ["Moved", "project"]:
            base = make(target=target, repository=True)
            worker(base, "displaced", crash=True)
            (base / "atlas" / "Project").mkdir()
            (base / "atlas" / "Project" / "new.md").write_text("new source occupant")
            assert worker(base) == ("completed" if target == "Moved" else "occupied")
            assert (base / "atlas" / "Project" / "new.md").read_text() == "new source occupant"
            passed(f"source recreation during move to {target}: new occupant survives; case-fold alias blocks publication")
        base = make(repository=True)
        fd = os.open(base / "atlas" / "Project" / "note.md", os.O_RDWR)
        try:
            worker(base, "displaced", crash=True)
            os.write(fd, b"late")
            os.fsync(fd)
            assert worker(base) == "changed-held-tree"
            assert (base / "state" / "held" / "note.md").read_text().startswith("late")
            (base / "state" / "baseline.json").unlink()
            assert worker(base) == "baseline-review"
            assert (base / "state" / "held" / ".git" / "HEAD").is_file()
        finally:
            os.close(fd)
        passed("late descriptor edit pins moved tree; losing the baseline afterward does not reconstruct or discard it")
        base = make(operation="delete")
        fd = os.open(base / "atlas" / "Project", FLAGS)
        try:
            worker(base, "remove-intent", crash=True)
            os.mkdir(".git", dir_fd=fd)
            assert worker(base) == "changed-held-tree"
            assert (base / "state" / "held" / ".git").is_dir()
        finally:
            os.close(fd)
        passed("persisted removal intent does not authorize deleting content later created through an open directory descriptor")
        base = make(repository=True)
        git(base / "atlas" / "Project", "worktree", "add", "--quiet", "--detach", str(base / "linked"))
        refresh(base)
        git(base / "linked", "status", "--porcelain")
        assert worker(base) == "git-topology-review"
        original = json.loads((base / "state" / "reviewed.json").read_text())["tree"]
        # COUNTEREXAMPLE ONLY: bypass the probe guard to show why whole-folder byte preservation is insufficient.
        (base / "atlas" / "Project").rename(base / "atlas" / "Moved")
        assert git(base / "linked", "status", "--porcelain", check=False).returncode != 0
        fd = os.open(base / "atlas" / "Moved", FLAGS)
        try:
            assert inventory(fd) == original
        finally:
            os.close(fd)
        print("COUNTEREXAMPLE Git worktree: raw directory move preserves metadata bytes but breaks the linked checkout; guarded move stopped", flush=True)
        passed("bounded directory primitive/journal checks only; nonempty delete, general Git topology and full Sync integration remain open")
    finally:
        for base in fixtures:
            shutil.rmtree(base)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--worker":
        print(apply(Path(sys.argv[2]), sys.argv[3]))
    else:
        harness()
