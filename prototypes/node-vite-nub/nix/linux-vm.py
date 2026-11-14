# Issue #35 probe: test script of linux-vm.nix (`values` is injected above). Every observation the
# evidence relies on is printed as one `OS-SYNC-VM <name> <json>` line.
import datetime as dt
import shlex
import time

gens = values["generations"]
proto = values["os"] + "/lib/os/sync-prototype"
config = "/home/alice/.config/os/sync.json"
unit = "os-sync.service"
# Atlas and replica state, minus the runner's own status file (and its .next temporary) and the lock database.
TREE = "cd ~ && find atlas .local/state/os/sync -type f ! -name 'status.json*' ! -name 'lock.sqlite*' -print0 | sort -z | xargs -0 sha256sum"


def report(name, value):
    print(f"OS-SYNC-VM {name} {json.dumps(value, sort_keys=True)}")


def alice_cmd(cmd):
    return "su -l alice --shell /bin/sh -c " + shlex.quote("export XDG_RUNTIME_DIR=/run/user/1000; " + cmd)


def alice(cmd):
    return machine.succeed(alice_cmd(cmd))


def alice_status(cmd):
    return machine.execute(alice_cmd(cmd))


def prop(name):
    return alice(f"systemctl --user show -P {name} {unit}").strip()


def props(*names):
    return {name: prop(name) for name in names}


def status():
    return json.loads(alice(f"os sync status --config {config}"))


def helper(*args):
    return alice(f"SYNC_PROTOTYPE_CONTAINER_CLI=podman {values['node']} {values['helper']} {proto} {' '.join(args)}").strip()


def wait(check, what, seconds=60):
    deadline = time.monotonic() + seconds
    while True:
        value = check()
        if value:
            return value
        if time.monotonic() > deadline:
            raise Exception(f"timed out waiting for {what}")
        time.sleep(0.5)


def activate(gen):
    out = alice(f"{gens[gen]}/activate 2>&1")
    report(f"activate-{gen}", [line for line in out.splitlines() if "unit" in line.lower() or "os-sync" in line])
    return out


def journal(since="", grep=None, name=unit, transport=None):
    # Root reads the unit's own output and the user manager's messages about it (`--user-unit`
    # would also match the caller's UID, i.e. root's).
    out = machine.succeed(f"journalctl --no-pager -o json {since} _SYSTEMD_USER_UNIT={name} + USER_UNIT={name}")
    entries = [json.loads(line) for line in out.splitlines() if line.strip()]
    return [e for e in entries if (grep is None or grep in str(e.get("MESSAGE", ""))) and (transport is None or e.get("_TRANSPORT") == transport)]


def messages(entries):
    return [(int(e["__REALTIME_TIMESTAMP"]) / 1e6, e.get("_PID", ""), str(e.get("MESSAGE", ""))) for e in entries]


def main_pid():
    return int(prop("MainPID"))


def api(release=None):
    if release is None:
        machine.succeed("systemctl stop os-api.service")
        return
    machine.succeed(f"systemctl set-environment PROBE_RELEASE={release}")
    machine.succeed("systemctl restart os-api.service")
    machine.wait_until_succeeds("curl -sf http://127.0.0.1:8787/__probe/release")


def login():
    machine.wait_until_tty_matches("1", "login: ")
    machine.send_chars("alice\n")
    machine.wait_until_tty_matches("1", "Password: ")
    machine.send_chars("foobar\n")
    machine.wait_until_tty_matches("1", "alice\\@machine")
    machine.wait_for_unit("user@1000.service")


def logout():
    machine.send_chars("exit\n")


def user_manager():
    return machine.execute("systemctl is-active user@1000.service")[1].strip()


def outbox():
    return alice("cat ~/atlas/outbox.json")


start_all()
machine.wait_for_unit("multi-user.target")

with subtest("boot without lingering: no user manager before login"):
    report("linger-file", machine.execute("ls /var/lib/systemd/linger")[1].strip())
    assert user_manager() != "active"
    login()
    report("user-manager-after-login", user_manager())

with subtest("fixtures: throwaway secret, scratch hub, test-only enrollment"):
    # Random bytes generated in the VM; they never leave it and are never printed.
    alice("mkdir -p -m 700 ~/.config/os-secrets && umask 077 && head -c 24 /dev/urandom | base64 > ~/.config/os-secrets/hub-token")
    alice(f"podman load -q -i {values['hubImage']}")
    alice("podman run -d --pull=never --name os-sync-commit-prototype --label os.sync-safety=throwaway --network none "
          "-e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=sync_prototype --tmpfs /var/lib/postgresql "
          "os-sync-hub-postgres:pinned")
    machine.wait_until_succeeds(alice_cmd("[ $(podman logs os-sync-commit-prototype 2>&1 | grep -c 'database system is ready to accept connections') -ge 2 ]"), timeout=dt.timedelta(seconds=120))
    report("hub-postgres", alice("podman exec os-sync-commit-prototype psql -U postgres -d sync_prototype -qAtc 'SELECT version()'").strip())
    helper("hub-init", "/home/alice/hub")
    helper("enroll", "/home/alice/atlas")
    alice("mkdir -p -m 700 ~/.local/state/os/sync")
    report("hub-counts-initial", helper("hub-counts"))

with subtest("absent service: up is an actionable error and starts nothing"):
    activate("off")
    report("cli-only-help", alice("os --help | sed -n 1,3p"))
    code, out = alice_status(f"os sync up --config {config} 2>&1")
    report("up-absent", {"exit": code, "output": out.strip()})
    assert code == 1 and "is not installed; enable Sync in Home Manager and activate. Not starting a fallback process." in out
    assert machine.execute("pgrep -u alice -f 'sync run'")[0] == 1
    s = status()
    report("status-absent", {"service": s["service"], "lifecycle": s["lifecycle"]})
    assert s["service"]["state"] == "absent"

with subtest("install/activation starts the service; no network gate; API absent"):
    out = activate("on")
    machine.wait_for_unit(unit, "alice")
    s = wait(lambda: (lambda s: s["lifecycle"]["observation"] == "fresh" and s["pending"]["outbox"] == 1 and s)(status()), "first capture")
    report("after-install", {"props": props("ActiveState", "SubState", "MainPID", "NRestarts", "UnitFileState", "After", "Wants", "Requires", "FragmentPath", "ExecStart"), "status": s})
    assert s["service"]["state"] == "active" and s["connection"]["state"] == "unreachable"
    assert "network" not in prop("After") + prop("Wants") + prop("Requires")

with subtest("repeated up/down"):
    first = main_pid()
    for i in range(2):
        out = alice(f"os sync down --config {config}")
        report(f"down-{i}", {"output": out.strip(), "props": props("ActiveState", "Result", "ExecMainStatus", "ExecMainCode", "UnitFileState")})
        assert prop("ActiveState") == "inactive" and prop("Result") == "success" and prop("UnitFileState") == "enabled"
    s = status()
    report("status-after-down", {"lifecycle": s["lifecycle"], "service": s["service"], "pending": s["pending"]})
    assert s["lifecycle"]["state"] == "stopped" and s["service"]["state"] == "inactive" and s["pending"]["outbox"] == 1
    pids = []
    for i in range(2):
        out = alice(f"os sync up --config {config}")
        machine.wait_for_unit(unit, "alice")
        pids.append(main_pid())
        report(f"up-{i}", {"output": out.strip(), "MainPID": pids[-1]})
    assert pids[0] == pids[1] != first

with subtest("more than five up/down cycles within the start-limit window: up stays idempotent"):
    # Manual starts count toward StartLimitBurst (5 per 300 s); `os sync up` clears the counter first.
    began = time.monotonic()
    cycles = []
    for i in range(7):
        alice(f"os sync down --config {config}")
        code, out = alice_status(f"os sync up --config {config} 2>&1")
        if code == 0:
            machine.wait_for_unit(unit, "alice")
        cycles.append({"up-exit": code, "up-output": out.strip(), "ActiveState": prop("ActiveState"), "Result": prop("Result")})
    report("up-down-cycles", {"cycles": cycles, "seconds": round(time.monotonic() - began, 2)})
    assert all(c["up-exit"] == 0 and c["ActiveState"] == "active" for c in cycles)

with subtest("same-generation activation"):
    before = main_pid()
    activate("on")
    report("same-generation-running", {"before": before, "after": main_pid()})
    assert main_pid() == before
    alice(f"os sync down --config {config}")
    activate("on")
    time.sleep(2)
    report("same-generation-after-down", props("ActiveState", "MainPID"))
    alice(f"os sync up --config {config}")
    machine.wait_for_unit(unit, "alice")

with subtest("API appears later: reconnect and submit without a restart, then outage without exit"):
    pid = main_pid()
    api("0.0.0")
    # pending is read from the outbox, connection from the runner's last tick: wait for both.
    s = wait(lambda: (lambda s: s["pending"]["outbox"] == 0 and s["connection"]["state"] == "connected" and s)(status()), "submission after the API appears")
    report("api-later", {"status": s, "hub": helper("hub-counts")})
    assert s["connection"]["state"] == "connected" and s["release"]["last"]["compatible"] is True
    since = "--since=@" + machine.succeed("date +%s").strip()
    api(None)
    wait(lambda: status()["connection"]["state"] == "unreachable", "unreachable again")
    time.sleep(12)
    # Several backoff retries (up to 4 s apart) in this window, one log line.
    output = [m for _, _, m in messages(journal(since, transport="stdout"))]
    report("api-gone", {"props": props("MainPID", "NRestarts", "ActiveState"), "output": output})
    assert main_pid() == pid and prop("NRestarts") == "0"
    assert len([m for m in output if "hub unreachable" in m]) == 1

with subtest("service vs foreground duplicate writer"):
    pid = main_pid()
    tree = alice(TREE)
    code, out = alice_status(f"timeout 20 os sync run --config {config} 2>&1")
    report("foreground-duplicate", {"exit": code, "output": out.strip()})
    assert code == 78 and "held by another sync run" in out
    assert main_pid() == pid and prop("ActiveState") == "active"
    assert alice(TREE) == tree

with subtest("changed configuration reaches the running service after a stop/start"):
    since = "--since=@" + machine.succeed("date +%s").strip()
    old = main_pid()
    activate("config")
    machine.wait_for_unit(unit, "alice")
    new = main_pid()
    cmdline = machine.succeed(f"tr '\\0' ' ' < /proc/{new}/cmdline")
    settings = alice("readlink -f ~/.config/os/sync.json").strip()
    log = wait(lambda: (lambda log: any(p == str(new) for _, p, _ in log) and log)(messages(journal(since))), "journal of the new process")
    report("changed-config", {"old": old, "new": new, "cmdline": cmdline, "settings": settings, "journal": log})
    assert new != old and settings in cmdline and "localhost:8787" in alice(f"cat {settings}")
    stopped = [t for t, p, m in log if p == str(old) and "stopped; local work preserved" in m]
    running = [t for t, p, m in log if p == str(new) and "sync: running" in m]
    assert stopped and running and stopped[0] <= running[0]
    assert not [m for _, _, m in log if "held by another" in m]

with subtest("stop offline with pending work, then restart"):
    alice("echo offline-edit > ~/atlas/note.md")
    wait(lambda: status()["pending"]["outbox"] == 1, "offline capture")
    box = outbox()
    start = time.monotonic()
    alice(f"os sync down --config {config}")
    report("stop-pending", {"seconds": round(time.monotonic() - start, 2), "props": props("Result", "ExecMainStatus")})
    assert outbox() == box and prop("ExecMainStatus") == "130"
    alice(f"os sync up --config {config}")
    machine.wait_for_unit(unit, "alice")
    s = wait(lambda: (lambda s: s["lifecycle"]["observation"] == "fresh" and s)(status()), "restart")
    assert s["pending"]["outbox"] == 1 and outbox() == box

with subtest("forced kill: native restart after RestartSec, work preserved"):
    box = outbox()
    old = main_pid()
    alice(f"systemctl --user kill -s SIGKILL {unit}")
    killed = time.monotonic()
    wait(lambda: prop("NRestarts") == "1" and prop("ActiveState") == "active", "restart after SIGKILL", 30)
    report("sigkill-restart", {"seconds": round(time.monotonic() - killed, 2), "old": old, "props": props("MainPID", "NRestarts", "Result")})
    s = wait(lambda: (lambda s: s["lifecycle"]["observation"] == "fresh" and s)(status()), "running after SIGKILL")
    assert s["pending"]["outbox"] == 1 and outbox() == box

with subtest("crash-restart throttling: no tight loop, start limit reached"):
    api("0.0.0")
    wait(lambda: status()["pending"]["outbox"] == 0, "pending submitted")
    alice(f"os sync down --config {config}")
    alice("systemctl --user set-environment OS_SYNC_PROBE_FAULT=capture-written")
    since = "--since=@" + machine.succeed("date +%s").strip()
    alice(f"os sync up --config {config}")
    alice("echo crash-loop > ~/atlas/note.md")
    wait(lambda: prop("ActiveState") == "failed", "start limit", 120)
    starts = [t for t, _, m in messages(journal(since)) if "sync: running" in m]
    gaps = [round(b - a, 2) for a, b in zip(starts, starts[1:])]
    s = status()
    report("crash-loop", {"starts": len(starts), "gaps": gaps, "props": props("Result", "NRestarts", "ActiveState"), "status": {"service": s["service"], "lifecycle": s["lifecycle"]}})
    assert prop("Result") == "start-limit-hit" and len(starts) >= 4 and min(gaps) >= 5
    assert s["service"]["state"] == "failed" and s["lifecycle"]["state"] != "running"
    alice("systemctl --user unset-environment OS_SYNC_PROBE_FAULT")
    # A failed unit after start-limit-hit: `up` alone starts it again.
    alice(f"os sync up --config {config}")
    s = wait(lambda: (lambda s: s["pending"]["outbox"] == 0 and s)(status()), "the crash-loop edit captured and submitted")
    report("after-crash-loop", {"entries": [e["request"]["id"] for e in json.loads(outbox())["entries"]], "hub": helper("hub-counts")})

with subtest("stop during an in-flight hub submission: forced kill at TimeoutStopSec, then safe recovery (no graceful stop)"):
    hub = helper("hub-counts")
    # Another hub session holds the receipts table, so the prototype's synchronous submission blocks.
    alice("podman exec -d os-sync-commit-prototype psql -U postgres -d sync_prototype "
          "-c 'BEGIN; LOCK TABLE probe.receipts IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(300); COMMIT;'")
    time.sleep(1)
    pid = main_pid()
    alice("echo stuck-edit > ~/atlas/note.md")
    wait(lambda: machine.execute(f"pgrep -P {pid}")[0] == 0, "a hub submission in flight")
    time.sleep(2)
    start = time.monotonic()
    alice(f"systemctl --user stop {unit}")
    elapsed = round(time.monotonic() - start, 2)
    report("stop-timeout", {"seconds": elapsed, "props": props("Result", "ExecMainCode", "ExecMainStatus", "ActiveState")})
    assert 9 <= elapsed <= 15 and prop("Result") == "timeout"
    alice("podman exec os-sync-commit-prototype psql -U postgres -d sync_prototype -qAtc "
          + shlex.quote("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE '%pg_sleep%' AND pid <> pg_backend_pid()"))
    alice(f"os sync up --config {config}")
    s = wait(lambda: (lambda s: s["pending"]["outbox"] == 0 and s)(status()), "the blocked submission completed after restart")
    box = json.loads(outbox())
    report("after-timeout-kill", {"hub-before": hub, "hub-after": helper("hub-counts"), "last": {k: box["entries"][-1][k] for k in ("origin", "outcome", "settled")}, "body": box["entries"][-1]["request"]["id"]})
    assert box["entries"][-1]["outcome"]["kind"] == "accepted"


with subtest("mismatched release with pending work: captured, no remote mutation; coordinated update: the submission resumes, old closure retained"):
    hub = helper("hub-counts")
    api("0.0.1")
    wait(lambda: status()["release"]["last"]["compatible"] is False, "mismatch observed")
    alice("echo edited-while-mismatched > ~/atlas/note.md")
    s = wait(lambda: (lambda s: s["pending"]["outbox"] == 1 and s)(status()), "capture while paused")
    time.sleep(3)
    report("mismatch", {"release": s["release"], "pending": s["pending"], "hub-before": hub, "hub-after": helper("hub-counts")})
    assert helper("hub-counts") == hub and "remote synchronization paused" in s["release"]["last"]["reason"]
    assert status()["pending"]["outbox"] == 1
    old = main_pid()
    activate("update")
    machine.wait_for_unit(unit, "alice")
    cmdline = machine.succeed(f"tr '\\0' ' ' < /proc/{main_pid()}/cmdline")
    s = wait(lambda: (lambda s: s["pending"]["outbox"] == 0 and (s["release"]["last"] or {}).get("compatible") is True and s)(status()), "submission after the update")
    last = json.loads(outbox())["entries"][-1]
    report("update", {"cmdline": cmdline, "release": s["release"], "pending": s["pending"], "hub-before": hub, "hub-after": helper("hub-counts"), "last": {k: last[k] for k in ("origin", "outcome", "settled")}})
    assert values["osNext"] in cmdline and main_pid() != old
    assert last["outcome"]["kind"] == "accepted" and helper("hub-counts") != hub
    profiles = alice("ls -l ~/.local/state/nix/profiles/ | grep home-manager")
    roots = machine.succeed("nix-store --gc --print-roots | grep -F home-manager || true")
    report("generations", {"profiles": profiles, "gc-roots": roots})
    assert gens["config"] in profiles

with subtest("conflicted work: stop and forced kill offline, then restart"):
    # The updated release (0.0.1) runs against the 0.0.1 API.
    wait(lambda: (lambda s: s["pending"]["outbox"] == 0 and s["release"]["last"]["compatible"])(status()), "caught up")
    report("hub-remote", helper("hub-remote", "/home/alice/hub"))
    alice("echo mine > ~/atlas/note.md")
    wait(lambda: status()["conflicts"]["count"] == 1, "a hub conflict")
    api(None)
    wait(lambda: status()["connection"]["state"] == "unreachable", "offline")
    alice("echo mine-2 > ~/atlas/note.md")
    box = outbox()
    start = time.monotonic()
    alice(f"os sync down --config {config}")
    down = round(time.monotonic() - start, 2)
    alice(f"os sync up --config {config}")
    machine.wait_for_unit(unit, "alice")
    alice(f"systemctl --user kill -s SIGKILL {unit}")
    wait(lambda: prop("ActiveState") == "active" and prop("NRestarts") == "1", "restart after SIGKILL", 30)
    s = wait(lambda: (lambda s: s["lifecycle"]["observation"] == "fresh" and s)(status()), "running")
    report("conflict-preserved", {"down-seconds": down, "conflicts": s["conflicts"], "pending": s["pending"], "hub": helper("hub-counts")})
    assert outbox() == box and alice("cat ~/atlas/note.md").strip() == "mine-2" and s["conflicts"]["count"] == 1

with subtest("compatible rollback with a conflict present: the old release runs on the same state, nothing changed"):
    # The prototype admits no new capture while a conflict awaits review, so the local work here is the
    # conflict entry plus the newer save held in the working file.
    api("0.0.1")
    wait(lambda: status()["connection"]["state"] == "connected", "hub reachable")
    hub = helper("hub-counts")
    box = outbox()
    note = alice("cat ~/atlas/note.md")
    tree = alice(TREE)
    s = status()
    report("before-rollback", {"release": s["release"], "pending": s["pending"], "conflicts": s["conflicts"], "hub": hub})
    assert s["conflicts"]["count"] == 1 and s["pending"]["workingFileDiffersFromBaseline"] is True
    activate("config")
    machine.wait_for_unit(unit, "alice")
    cmdline = machine.succeed(f"tr '\\0' ' ' < /proc/{main_pid()}/cmdline")
    s = wait(lambda: (lambda s: s["lifecycle"]["observation"] == "fresh" and s["lifecycle"]["pid"] == main_pid() and s["release"]["last"] and s)(status()), "running after rollback")
    time.sleep(3)
    report("rollback", {"cmdline": cmdline, "release": s["release"], "pending": s["pending"], "conflicts": s["conflicts"], "hub-before": hub, "hub-after": helper("hub-counts")})
    assert values["os"] in cmdline and outbox() == box and alice("cat ~/atlas/note.md") == note and alice(TREE) == tree
    assert s["release"]["last"]["compatible"] is False and helper("hub-counts") == hub
    assert s["conflicts"]["count"] == 1 and s["pending"]["workingFileDiffersFromBaseline"] is True

with subtest("incompatible newer local state: one refusal with exit 78, no restart, nothing changed"):
    alice(f"systemctl --user stop {unit}")
    # Fixture: no newer build exists, so the test writes the newer format marker (as sync-cases.mjs does).
    alice("cd ~/.local/state/os/sync && cp identity.json /tmp/identity.json.v1 && sed -i 's/\"stateFormat\":1/\"stateFormat\":2/' identity.json && grep -q '\"stateFormat\":2' identity.json")
    tree = alice(TREE)
    since = "--since=@" + machine.succeed("date +%s").strip()
    alice(f"os sync up --config {config}")
    wait(lambda: prop("ActiveState") == "failed", "refusal", 90)
    # Longer than RestartSec (5 s): a restart would have happened by now.
    time.sleep(12)
    refusals = [m for _, _, m in messages(journal(since)) if "newer than this build" in m]
    s = status()
    report("incompatible-state", {"props": props("Result", "NRestarts", "ExecMainStatus", "ActiveState"), "message": refusals[:1], "count": len(refusals), "service": s["service"]})
    assert prop("ExecMainStatus") == "78" and prop("NRestarts") == "0" and prop("ActiveState") == "failed"
    assert len(refusals) == 1 and alice(TREE) == tree
    alice("cp /tmp/identity.json.v1 ~/.local/state/os/sync/identity.json")
    alice(f"os sync up --config {config}")
    machine.wait_for_unit(unit, "alice")

with subtest("persistent disablement keeps Atlas and replica state"):
    tree = alice(TREE)
    activate("off")
    report("disabled", {"load": prop("LoadState"), "pgrep": machine.execute("pgrep -u alice -f 'sync run'")[0]})
    assert prop("LoadState") == "not-found" and alice(TREE) == tree
    s = status()
    report("status-disabled", {"service": s["service"], "conflicts": s["conflicts"], "lifecycle": s["lifecycle"]})
    assert s["conflicts"]["count"] == 1
    activate("config")
    machine.wait_for_unit(unit, "alice")

with subtest("network down at start, non-loopback hub address: no exit, bounded backoff, probe timeout, clean stop during a probe, recovery"):
    # VM fixture: the API answers on 10.77.0.1:8788 in netns `hub`, reached over the veth link os-net0.
    api("0.0.0")
    machine.succeed("ip netns add hub && ip link add os-net0 type veth peer name os-net1 netns hub"
                    " && ip addr add 10.77.0.2/24 dev os-net0 && ip link set os-net0 up"
                    " && ip -n hub addr add 10.77.0.1/24 dev os-net1 && ip -n hub link set os-net1 up")
    machine.succeed("systemctl start os-api-unix.service os-api-hub-ns.service")
    machine.wait_until_succeeds("curl -sf --max-time 2 http://10.77.0.1:8788/__probe/release")
    # The link to the hub goes down before the service starts on the new address.
    machine.succeed("ip link set os-net0 down")
    report("net-down", {"route": machine.execute("ip -4 route get 10.77.0.1 2>&1")[1].strip(), "curl": machine.execute("curl -sS --max-time 3 http://10.77.0.1:8788/__probe/release 2>&1")[1].strip()})
    since = "--since=@" + machine.succeed("date +%s").strip()
    activate("net")
    machine.wait_for_unit(unit, "alice")
    pid = main_pid()
    s = wait(lambda: (lambda s: s["lifecycle"]["observation"] == "fresh" and s["connection"]["state"] == "unreachable" and s)(status()), "running offline on the new address")
    report("net-start-offline", {"connection": s["connection"], "props": props("MainPID", "NRestarts", "ActiveState"), "after": prop("After")})
    # Link up, but SYNs to the hub are dropped: every probe runs into its 1 s timeout.
    machine.succeed("iptables -I OUTPUT -d 10.77.0.1 -p tcp --dport 8788 -j DROP && ip link set os-net0 up")
    s = wait(lambda: (lambda s: "timeout" in str(s["connection"].get("error", "")) and s)(status()), "a probe timeout", 30)
    time.sleep(12)
    output = [m for _, _, m in messages(journal(since, transport="stdout"))]
    report("net-blackholed", {"connection": status()["connection"], "props": props("MainPID", "NRestarts", "ActiveState"), "output": output})
    assert main_pid() == pid and prop("NRestarts") == "0" and prop("ActiveState") == "active"
    assert status()["connection"]["retryInMs"] <= 4000
    assert len([m for m in output if "hub unreachable" in m]) <= 2
    # Stop just after a new reachability probe opened its socket (a new SYN-SENT port to the hub).
    # Node's fetch keeps an aborted connect open until undici's 10 s connect timeout (nodejs/undici#4405);
    # `sync run` exits explicitly once its shutdown is done (Q49), so the stop must not wait for it.
    tree = alice(TREE)
    since = "--since=@" + machine.succeed("date +%s").strip()
    ports = "ss -Htn state syn-sent dst 10.77.0.1 | awk '{print $3}' | sort"
    stop = machine.succeed(
        f"{ports} > /tmp/syn-a; for i in $(seq 500); do {ports} > /tmp/syn-b; "
        "[ -n \"$(comm -13 /tmp/syn-a /tmp/syn-b)\" ] && break; mv /tmp/syn-b /tmp/syn-a; sleep 0.02; done; "
        "echo new-probe-socket: $(comm -13 /tmp/syn-a /tmp/syn-b); ss -Htnp state syn-sent dst 10.77.0.1; t0=$(date +%s%N); "
        + alice_cmd(f"os sync down --config {config}")
        + "; echo elapsed-ms=$(( ($(date +%s%N) - t0) / 1000000 ))"
    )
    elapsed = int(stop.rsplit("elapsed-ms=", 1)[1])
    stopped = [m for _, p, m in messages(journal(since)) if p == str(pid) and "stopped; local work preserved" in m]
    report("net-stop-during-probe", {"output": stop.strip(), "elapsed-ms": elapsed, "props": props("Result", "ExecMainCode", "ExecMainStatus", "ActiveState"), "stopped-line": stopped, "tree-unchanged": alice(TREE) == tree})
    assert "new-probe-socket: 10.77.0.2:" in stop and "users:" in stop
    assert elapsed <= 3000 and prop("Result") == "success" and prop("ExecMainStatus") == "130"
    assert stopped and alice(TREE) == tree
    alice(f"os sync up --config {config}")
    machine.wait_for_unit(unit, "alice")
    pid = main_pid()
    wait(lambda: "timeout" in str(status()["connection"].get("error", "")), "offline again", 30)
    machine.succeed("iptables -D OUTPUT -d 10.77.0.1 -p tcp --dport 8788 -j DROP")
    s = wait(lambda: (lambda s: s["connection"]["state"] == "connected" and s)(status()), "recovery when the path is restored", 30)
    report("net-restored", {"connection": s["connection"], "release": s["release"], "props": props("MainPID", "NRestarts")})
    assert main_pid() == pid and prop("NRestarts") == "0"
    activate("config")
    machine.wait_for_unit(unit, "alice")
    machine.succeed("systemctl stop os-api-hub-ns.service os-api-unix.service && ip link del os-net0 && ip netns del hub")

with subtest("logs: bounded, no secret value or document contents"):
    alice("podman rm -f os-sync-commit-prototype")
    entries = journal()
    report("journal-lines", {"total": len(entries), "own-output": len(journal(transport="stdout"))})
    text = "\n".join(m for _, _, m in messages(entries))
    for word in ["offline-edit", "crash-loop", "edited-while-mismatched", "mine-2", "hub!"]:
        assert word not in text, word
    # The secret is compared inside the VM only.
    assert machine.execute("journalctl --no-pager -o cat | grep -qF -f /home/alice/.config/os-secrets/hub-token")[0] == 1
    assert machine.execute("grep -rqF -f /home/alice/.config/os-secrets/hub-token /home/alice/.config/os /home/alice/.local/state/os /home/alice/atlas")[0] == 1
    # Everything the VM added to the store (the activated profiles) lives in the overlay's upper dir.
    report("vm-built-store-paths", machine.succeed("ls /nix/.rw-store/upper").split())
    assert machine.execute("grep -rqF -f /home/alice/.config/os-secrets/hub-token /nix/.rw-store/upper")[0] == 1
    # Why the module sets no LogRateLimit*: journald does not apply them to user units here.
    alice("systemd-run --user --wait --unit=os-log-flood -p LogRateLimitIntervalSec=30 -p LogRateLimitBurst=100 sh -c 'for i in $(seq 1000); do echo flood-line-$i; done; sleep 1'")
    time.sleep(2)
    flood = len(journal(name="os-log-flood.service", transport="stdout", grep="flood-line-"))
    report("user-unit-rate-limit", {"written": 1000, "kept": flood, "journald.conf": machine.succeed("cat /etc/systemd/journald.conf"), "disk-usage": machine.succeed("journalctl --disk-usage").strip()})
    assert flood == 1000

with subtest("logout without lingering stops the service gracefully; login starts it"):
    since = "--since=@" + machine.succeed("date +%s").strip()
    logout()
    machine.wait_until_succeeds("! systemctl is-active user@1000.service", timeout=dt.timedelta(seconds=60))
    log = wait(lambda: (lambda log: any("stopped; local work preserved" in m for _, _, m in log) and log)(messages(journal(since))), "journal of the stop")
    report("logout-no-linger", {"user-manager": user_manager(), "journal": log})
    assert any("stopped; local work preserved" in m for _, _, m in log)
    login()
    machine.wait_for_unit(unit, "alice")

with subtest("reboot without lingering: nothing before login, API absent at boot, later recovery"):
    machine.shutdown()
    machine.start()
    machine.wait_for_unit("multi-user.target")
    time.sleep(5)
    report("reboot-no-linger", {"user-manager": user_manager(), "sync": machine.execute("pgrep -u alice -f 'sync run'")[0]})
    assert user_manager() != "active"
    login()
    machine.wait_for_unit(unit, "alice")
    s = wait(lambda: (lambda s: s["lifecycle"]["observation"] == "fresh" and s)(status()), "running after login")
    assert s["connection"]["state"] == "unreachable"
    api("0.0.0")
    wait(lambda: status()["connection"]["state"] == "connected", "recovery")

with subtest("lingering on (VM only): logout keeps it; reboot starts it before login"):
    machine.succeed("loginctl enable-linger alice")
    pid = main_pid()
    logout()
    time.sleep(15)
    report("logout-linger", {"user-manager": user_manager(), "same-pid": main_pid() == pid})
    assert user_manager() == "active" and main_pid() == pid
    machine.shutdown()
    machine.start()
    machine.wait_for_unit("multi-user.target")
    # Root-only observation first: no su session exists yet.
    machine.wait_until_succeeds("pgrep -u alice -f 'sync run'", timeout=dt.timedelta(seconds=60))
    sessions = json.loads(machine.succeed("loginctl list-sessions --json=short"))
    report("reboot-linger", {"user-manager": user_manager(), "sessions": sessions, "api": machine.execute("systemctl is-active os-api.service")[1].strip()})
    # Only the user manager's own session; nobody logged in.
    assert [s["class"] for s in sessions] == ["manager"]
    s = wait(lambda: (lambda s: s["lifecycle"]["observation"] == "fresh" and s)(status()), "running")
    assert s["connection"]["state"] == "unreachable"
    pid = main_pid()
    api("0.0.0")
    wait(lambda: status()["connection"]["state"] == "connected", "recovery after boot")
    report("boot-recovery", props("MainPID", "NRestarts"))
    assert main_pid() == pid and prop("NRestarts") == "0"
