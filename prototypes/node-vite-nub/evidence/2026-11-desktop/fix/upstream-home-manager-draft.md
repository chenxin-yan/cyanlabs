# DRAFT — not posted. Upstream issue for nix-community/home-manager

Prepared by the issue #35 probe (owner decision Q47: the behaviour is accepted unpatched; this draft
is for the owner to post or drop). Search before drafting: `upstream-search.sh`, log
`darwin/../linux/upstream-search.log` in this directory. Related upstream items, none open for macOS < 26:

- #8829 (closed by #9222): colima's agent stops in more than 1 s, so its restart fails with I/O error 5.
- #9222 (merged 2026-05-01): `launchctl bootout --wait`.
- #9585 (closed by #9587): `--wait` does not exist before macOS 26; activation fails on macOS 14/15.
- #9586 (closed unmerged 2026-07-01): replace `--wait` with a poll of `launchctl print`, up to 30 s, on all versions.
- #9587 (merged 2026-07-02): `--wait` only on macOS 26 and later; earlier versions are back to `sleep 1`.

So the #8829 failure is still present on macOS 13–15.

---

**Title:** launchd: on macOS < 26 an agent restart waits a fixed 1 s after `bootout`; a slower stop makes `bootstrap` fail (I/O error 5) and leaves the agent unloaded

### Issue description

`setupLaunchAgents` restarts a changed agent with `launchctl bootout`, then a fixed `sleep 1` on
macOS < 26 (since #9587), then `launchctl bootstrap`. `bootout` returns before the process has
exited; launchd keeps the service listed (`state = SIGTERMed`) until it exits or `ExitTimeOut` kills
it. If the agent needs more than about 1 s to stop, `bootstrap` fails with
`Bootstrap failed: 5: Input/output error`, the restore of the old plist fails the same way, and the
agent stays unloaded after the activation (no instance in the domain until the next activation or a
manual `launchctl bootstrap`). This is #8829 again, for every macOS before 26.

Source at `b787c48e2ec57a9d098f5c2721882a3bc1e16f97`, `modules/launchd/default.nix`:

```sh
# 329
version="$(/usr/bin/sw_vers --productVersion | cut -d. -f 1)"
# 383-394, bootoutAgent
if [[ "$version" -ge "26" ]]; then
  if bootout_output=$(run /bin/launchctl bootout --wait "$domain/$agentName" 2>&1); then
    # --wait already makes sure it was unloaded (BUT we can only use it in >=26)
    return 0
  fi
else
  if bootout_output=$(run /bin/launchctl bootout "$domain/$agentName" 2>&1); then
    # Otherwise on <26 give the system a moment to fully unload the agent
    run sleep 1
    return 0
  fi
fi
# 430-433, bootstrapAgent
bootstrap_output=$(run /bin/launchctl bootstrap "$domain" "$dstPath" 2>&1) || {
  if [[ "$bootstrap_output" == *"Bootstrap failed: 5: Input/output error"* ]]; then
    errorEcho "Failed to start agent '$domain/$agentName' with I/O error (code 5)"
```

The same `else` branch is on `master` (see the search log for the commit checked).

### Minimal reproduction

macOS 14 (any version before 26), Home Manager standalone or as a nix-darwin module:

```nix
{ pkgs, ... }:
let
  rev = "1"; # change to "2" and switch again
in
{
  launchd.agents.slow-stop = {
    enable = true;
    config = {
      # Takes about 3 s to exit after SIGTERM.
      ProgramArguments = [ "/bin/sh" "-c" "trap 'sleep 3; exit 0' TERM; echo rev ${rev}; while :; do sleep 1; done" ];
      RunAtLoad = true;
      KeepAlive = true;
      ExitTimeOut = 10;
    };
  };
}
```

1. Switch with `rev = "1"`; `launchctl print gui/$(id -u)/org.nix-community.home.slow-stop` shows it running.
2. Change `rev` to `"2"` and switch again.

### Expected behaviour

The activation waits until the old instance has left the domain (bounded, e.g. by the agent's
`ExitTimeOut` plus a margin), then bootstraps the new plist, as `bootout --wait` does on macOS 26.
#9586's poll of `launchctl print` would do this on every version.

### Actual behaviour

```text
Stopping agent 'gui/501/org.nix-community.home.slow-stop'...
Starting agent 'gui/501/org.nix-community.home.slow-stop'
Failed to start agent 'gui/501/org.nix-community.home.slow-stop' with I/O error (code 5)
This typically happens when the agent wasn't unloaded before attempting to bootstrap the new agent.
Restoring previous agent 'gui/501/org.nix-community.home.slow-stop'
Failed to start agent 'gui/501/org.nix-community.home.slow-stop' with I/O error (code 5)
...
Failed to activate one or more LaunchAgents
```

The activation exits 1. After the old process exits, `launchctl print` reports the service as not
found: nothing runs until the next activation.

Observed with our own agent (`dev.os.sync`, stopped by SIGSTOP so it is killed at `ExitTimeOut`):
the activation exited 1 with the output above, the old instance was listed as `SIGTERMed` 1.5 s
after the activation, and 9 s later nothing was loaded. A normal stop of the same agent takes
23–35 ms (median 28 ms over 10 runs) and the restart works.

### System information

- Home Manager `b787c48e2ec57a9d098f5c2721882a3bc1e16f97` (2026-11-04, release 26.11), Nixpkgs `f9a75f41be3a74eab55d3a7679d34ad6cc0da977`
- macOS 14.8.7 (23J520), arm64, in a Tart VM; host macOS 14.7.1 (23H222), Apple M1 Max
- Nix 2.35.6, multi-user, standalone Home Manager generations activated with `<generation>/activate`
