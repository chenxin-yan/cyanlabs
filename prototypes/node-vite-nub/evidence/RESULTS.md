# Final pass: owner decisions Q49–Q51 and the fix-pass review (issue #35) — 2026-11-14

Applies the owner's decisions Q49–Q51 and every finding of the fix-pass review (B1, non-blocking
1–11, overclaims O1–O6). Code commits:

- `f7c5494`: Q49 (explicit exit), the Linux VM subtest order, the macOS `stopProbe` phase, wording.
- `a626594`, **the final code commit**: the macOS driver expects launchd's `78: EX_CONFIG` (its
  refusal assertion had never run before this pass and compared against a bare `78`), plus a reset
  step for the Tart runner. Only `nix/darwin-vm.mjs` and the runners changed.

Every check below ran at `a626594`, except the Linux red run, which is a mutant of `f7c5494`. The
package, the VM test and the fixtures checks have the same derivations at `f7c5494`, `a626594` and
the evidence commit (`final/linux/same-drv.log`). Logs are in [2026-11-desktop/final/](2026-11-desktop/final/):

- `linux/`: the Linux host and the NixOS VM, `linux-run.sh`.
- `darwin/`: the Mac host, `darwin-run.sh`.
- `darwin-tart/`: one throwaway Tart VM, `mac-run.sh` on the host and `vm-steps.sh` in the VM.

Each log's `exit` line is the tested command's status. The test is the last command, an `&&`
chain, or `s=$?; …; exit $s` (review B1).

The requirement-by-requirement result for #35 is the final table in the
[README](../README.md#issue-35-requirement-by-requirement-final-pass-2026-11-14).

## Q49: `sync run` exits once its shutdown is done

`apps/cli/src/cli.ts`: `sync run` sets a flag. After `app.execute()` returns, the main guard sets the
exit status as before (130 on a signal stop, 78 on a refusal), waits for stderr to flush and calls
`process.exit()`. By then `runSync` has done three things:

- published its `stopped` status;
- logged `sync: stopped; local work preserved`;
- closed both locks.

Every write it makes is synchronous, and the prototype's calls are synchronous too, so no write is
pending. The exit only drops what keeps the event loop alive afterwards: the aborted connect that
undici holds until its 10 s connect timeout (nodejs/undici#4405, still open:
`final/linux/upstream-search.log`). Other commands are unchanged.

The tests require a clean stop during an in-flight reachability probe:

- Linux VM, network subtest: right after a new SYN-SENT socket to the blackholed hub appears,
  `os sync down` must take at most 3 s and end with `Result=success` and exit 130. The stop line
  must be logged by that PID, and the Atlas and state tree must be unchanged.
- macOS, new `stopProbe` phase of `nix/darwin-vm.mjs`: the `unroutable` generation points the hub
  at `192.0.2.1:8788` (TEST-NET-1; `curl` there times out, exit 28). The phase writes an edit, then
  stops twice, each time right after a new SYN-SENT socket to that address appears:
  - `launchctl kill SIGTERM`: the process must exit within 3 s and launchd must report exit 130;
  - `os sync down`: it must return within 3 s.

  The outbox bytes and the Atlas and state tree must be unchanged, and both stop lines logged.

| Platform | Run | Log | Exit | Stop |
| --- | --- | --- | --- | --- |
| Linux | before (fix pass, `3c6d51c`) | `fix/linux/vm.log` | 0 | 10.47 s, `Result=timeout`, SIGKILL (the old test accepted ≤ 11 s) |
| Linux | red: `f7c5494` without the exit line | `linux/red-vm-no-explicit-exit.log` | 1 | `down` 10.30 s, `Result=timeout`, `ExecMainStatus=9`; the assertion fails |
| Linux | green: `a626594` | `linux/vm.log` (`net-stop-during-probe`) | 0 | `down` **0.25 s** (252 ms), `Result=success`, exit 130, stop line from that PID, tree unchanged |
| macOS (Tart, launchd) | red: package `qx8frrw0…` built in the VM without the exit line | `darwin-tart/red-stop-probe.log` | 1 | SIGTERM: exit after 10.57 s (code 130, once undici's connect timeout fires); `down` 10.23 s |
| macOS (Tart, launchd) | green: package `1idr9z95…` (`a626594`) | `darwin-tart/stop-probe.log` | 0 | SIGTERM: exit after **0.03 s**, code 130; `down` **0.21 s**; outbox and tree unchanged; two stop lines |

What was pending at the stop:

- Linux: the unresolved conflict entry and the newer save in the working file. The prototype
  captures nothing while a conflict awaits review.
- macOS: one unsettled outbox entry (no hub on the Mac) and a working file that differs from the
  baseline.

Both were byte-identical after the explicit exit. The process-level cases (25 on Linux, 22 on
macOS) and the Linux VM's other stops pass unchanged:

- Linux VM: offline stop 0.24 s; logout stop; refusal exit 78.
- macOS main: stop with pending work 0.22 s; SIGTERM exit 130.

## Q50: unsandboxed darwin builds accepted; Crust's update check has no switch in 0.5.6

- Accepted limit: the darwin package builds only without the Nix sandbox. With `sandbox = true` it
  stops in pnpm 12.9.0's `.bin/crust` shim (fix-pass Q48b). **Recheck when Nixpkgs ships pnpm
  ≥ 12.19** (pnpm/pnpm#17750, fixed by #17757, first in v12.19.0; `final/linux/upstream-search.log`).
  No workaround was built, so review non-blocking 9 (`patchShebangs` of the CLI's `.bin`) was not
  done either.
- Crust's update check:
  - Crust's current documentation (crustjs.com, Extensions → Update Notifier) says the check is
    skipped when `CI` or `NO_UPDATE_NOTIFIER` is set, or when stderr is not a TTY.
  - The locked Crust 0.5.6 build tool implements none of these (`linux/crust-update-check.log`,
    exit 0). It registers `updateNotifier({ currentVersion, packageName })`, and its post-run hook
    goes straight to the cache read and the registry fetch. The bundle contains neither
    `NO_UPDATE_NOTIFIER` nor `process.env.CI`.
  - The darwin host build printed "Update available" again (`darwin/package-rebuild.log`) although
    a Nix build's stderr is not a TTY.

  So the locked version has no switch to set. Nothing was added to the Nix build; recheck with a
  Crust upgrade. On Linux the sandbox blocks the check (`fix/linux/net-canary.log`).

## Q51: macOS lifecycle on the final code (Tart VM)

The VM was created from `ghcr.io/cirruslabs/macos-sonoma-base:latest`, which resolved to the same
`@sha256:e2ebdfc4…` as before: macOS 14.8.7 (23J520), APFS case-insensitive, Nix 2.35.6. It ran
Tart 2.30.0 (Nixpkgs `b6018f87`) on the Mac host. Inside the VM it built Nixpkgs `f9a75f41` and Home
Manager `b787c48e` at `a626594`. The package was `1idr9z95…`, the same output path as the Mac
host's.

| Phase | Log | Exit | Result |
| --- | --- | --- | --- |
| VM, Nix, source, build | `vm-{create,run,ssh,nix-install}.log`, `copy-source.log`, `build.log` | 0 | generations as in the mac-vm stage plus `unroutable` |
| `main` | `main.log` | 0 | all 22 subtests (see below) |
| `stopProbe` red, then green | `red-build.log`, `red-stop-probe.log`, `stop-probe.log` | 0, 1, 0 | Q49 above |
| `logout` (`bootout gui/501`, `launchctl reboot logout`) | `logout.log` | 0 | graceful stop each time; auto-login restarts it in ~9 s |
| reboot with auto-login, `boot` | `reboot-autologin.log` | 0 | running after login, API absent then connected, `runs 1` |
| `identity` | `identity-after-reboot.log` | 1 | the driver expects the device number to change (the mac-vm stage's finding); here it did not: 16777228 before and after, 0 refusals |
| `reenroll` | `reenroll.log` | 0 | |
| reboot without auto-login, `prelogin` | `reboot-no-autologin.log` | 0 | nothing runs; `up` refuses ("no gui/501 login session") |
| reboot with auto-login again, `boot` | `reboot-login-again.log` | 0 | running; device number again 16777228 |
| `scan` | `secret-scan.log` | 0 | throwaway secret absent from logs, settings, state, Atlas, plists and 107 generation store paths; no document text in the logs |
| sync cases (portable) against the package | `sync-cases-package.log` | 0 | 22 PASS |
| bind race, 300 per variant | `bind-race-package.log` | 0 | 600/600 admit exactly one; the other exits 78 (winners 155/145, 164/136) |
| Home Manager restart-window repro | `hm-repro.log` | 1 (the `rev2` activation's own status) | see below |
| VM and image deleted; Tart folders removed | `vm-delete.log` | 0 | `tart list` empty; no `~/.tart`, Tart caches or tart process |

`main`, the parts this pass asked for or changed:

- **Refusal exit 78 under launchd.** The newer local state is refused with `last exit code = 78:
  EX_CONFIG`, 4 refusals in 35 s at gaps of 10.12 and 10.28 s, nothing changed (Q46 accepted
  limit).
- **Foreground duplicate.** Refused with exit 78 for the same path and for upper case.
- **Bind lock under launchd.** The agent's first binding created
  `-rw------- ~/.local/state/os/sync-bind.sqlite`; the binding then passed.
- **Other values:**
  - down/up and up during a teardown pass;
  - normal stop 24–34 ms (median 30);
  - overlapping-generation activation exits 1 (Home Manager's window, below);
  - crash loop 10.0–10.2 s apart;
  - mismatch reason, update to `0.0.1` and rollback, with pending work;
  - log retention (`sync.log.1` 2071 bytes, writer continues at offset 0);
  - screen lock.

**Device numbers (Q43): new observation.** In this VM the Data volume kept `st_dev` 16777228 across
all three reboots, so the replica ran after each one. In the mac-vm stage VM it changed on each of
three boots (16777230 → 16777228 → 16777229) and the replica refused. Both VMs came from the same
image. A suspicion, not checked: the order in which the Data and `/nix` APFS volumes mount assigns
the numbers. Reboot with a working replica on macOS therefore depends on the boot. The requirement
stays **fails** (Q43, a Sync specification condition).

**Home Manager's restart window.** `final/hm-repro.nix` builds two generations of the draft's
trivial agent (`slow-stop`: about 3 s to stop after SIGTERM), differing only in `rev`.

1. Activating `rev1` runs it.
2. Activating `rev2` exits 1 after 2 s. The log shows `Failed to start agent
   'gui/501/org.nix-community.home.slow-stop' with I/O error (code 5)` twice (bootstrap, then the
   restore), then "Failed to activate one or more LaunchAgents".
3. Right after, the old instance is still listed as `SIGTERMed`. 12 s later launchd reports `Could
   not find service` and no instance runs.

The upstream draft now shows this output and the tested versions; it is still not posted
(`fix/upstream-home-manager-draft.md`). Home Manager `master` (`82ce401a`) still has the `sleep 1`
branch, and no open issue covers it (`final/linux/upstream-search.log`).

Attempts kept:

- `attempt1-main.log` (exit 1, at `f7c5494`): the refusal assertion expected `78`, while launchd
  prints `78: EX_CONFIG`. The refusal itself was correct.
- `attempt1-red-stop-probe.log` (no `exit` line): the failed assertion had left the newer-state
  fixture in place, so this run was stopped.
- `attempt1-{build,copy-source,red-build}-f7c5494.log`: these built the same generations.

The VM state was then reset (`reset.log`: CLI-only generation; Atlas, state, secret, logs and red
build removed) and everything above was rerun at `a626594`.

## Review findings

| Finding | Change | Proof | Exit |
| --- | --- | --- | --- |
| B1: four logs recorded a trailing command's exit | Runners now end with the test, an `&&` chain or `s=$?; …; exit $s`; rerun at the final code | `linux/package-rebuild.log` (`p13g62k8…`, NAR `sha256-U448pPVp…jIVA=`, `--rebuild` last); `darwin/package-rebuild.log` (`1idr9z95…`, NAR `sha256-AfUUxkgp…W5L4=`); `darwin/sync-cases-package.log` (22 PASS); `darwin/bind-race-package.log` (600/600) | 0 each |
| O4: the fix-pass table listed those four as exit 0 | The fix-pass rows now say whose exit it was and point here | fix-pass section below | — |
| N1: the macOS lifecycle was never run with exit 78 and the bind lock | Q51 above | `darwin-tart/main.log` | 0 |
| N2, O1, O2: the VM had no pending work during the mismatch, update and rollback | Subtest order: mismatch → coordinated update with pending work → conflict → rollback with the conflict present | `linux/vm.log`, details below | 0 |
| N3, O5: `darwin-tart/inputs.log` was a cache replay; `shim.log` ran under `relaxed` | Fix-pass Q48b table annotated | — | — |
| N4: `/tmp/os-35-fix` left on Linux | Removed | `linux/host-cleanup.log` | see Machines |
| N5: "candidate" in `nix/darwin-vm.nix` and `nix/darwin-vm.mjs` | Both removed; none left in code or docs | `grep -rni candidate nix apps/cli/src` finds nothing | — |
| N6: README said `os-smoke` runs "in the sandbox" | "in the Nix sandbox on Linux only" | README packaging section | — |
| N7: the bind lock is per `$HOME`, not per user | Code comment, error text, test comments and docs say "bind lock under HOME"; the one-writer section says per home folder | `apps/cli/src/sync.ts` `bindExclusively()`; RESULTS one-writer section | — |
| N8: the draft's "Actual behaviour" was adapted, not run | Real repro output | `darwin-tart/hm-repro.log` | 1 (expected) |
| N9: `patchShebangs` option for the darwin sandbox | Not done: a workaround, and Q50 accepts unsandboxed builds | — | — |
| N10: Q46 consequence | Recorded: on Linux a refusal is final until the next `os sync up`, activation or login. A root missing at login (a late mount) is refused once (exit 78) and not retried; before Q46 it had 5 tries over 25 s | README table row 14 | — |
| N11: "**fails** gracefully" | "graceful stop: **fails**" | README table rows 23, 32 | — |
| O3: the M column rested on the mac-vm package `knmf488b` | Every M lifecycle row now cites `final/darwin-tart/` at `a626594`; the table states the commit per column | README | — |
| O6: the writer report claimed "candidate" removed and no Linux scratch | Both corrected above (N4, N5) | — | — |

Linux VM, new subtest order (`linux/vm.log`, 24 subtests, exit 0):

| Step | Observation |
| --- | --- |
| Mismatch with pending work | API `0.0.1`, CLI `0.0.0`: an edit is captured (`pending.outbox: 1`), the reason is reported, hub `5|5|0` before and after: no remote mutation while work is pending |
| Coordinated update | the `update` generation runs `os-0.0.1`; the paused submission is accepted (`local-4`, revision 6), outbox 0, hub `5|5|0` → `6|6|0`: the submission resumes after the update; the `config` generation stays in the profiles (old closure kept) |
| Conflict | under `0.0.1`: a remote revision, then a local edit → conflict 1; offline `down` (0.25 s), `up`, SIGKILL, restart: outbox and `mine-2` unchanged, conflict 1, hub `7|8|1` |
| Rollback with the conflict present | the `config` generation runs `os-0.0.0` on the same state: release mismatch reported, conflict 1, working file differs; outbox, working file, Atlas and state tree and hub `7|8|1` unchanged |

## Final checks at `a626594`

| Check | Log | Exit | Result |
| --- | --- | --- | --- |
| Pins (Linux): Nix 2.35.6, sandbox on; dev shell Node 26.13.0, pnpm 12.9.0 | `linux/pins.log` | 0 | |
| `packages.x86_64-linux.os`, then `--rebuild` (last) | `linux/package-rebuild.log` | 0 | `p13g62k8…-os-0.0.0`, NAR `sha256-U448pPVpNHd33tavKG8bGa0gOlWMbC5TLEKID3/jIVA=` reproduced |
| Sync cases, Linux package, real prototype hub | `linux/sync-cases-package.log` | 0 | 25 PASS |
| Bind race, Linux package | `linux/bind-race-package.log` | 0 | 600/600 (winners 167/133, 151/149) |
| `checks.x86_64-linux.linux-vm`, `--rebuild` | `linux/vm.log` | 0 | 24 subtests |
| `checks.x86_64-linux.{os,os-smoke,os-closure,home-manager-fixtures}`, `--rebuild` | `linux/checks-rebuild.log` | 0 | `PACKAGE_SMOKE_PASSED`, fixtures 28 PASS |
| `nix flake check -L --all-systems` | `linux/flake-check.log` | 0 | `all checks passed!`; it reran nothing ("running 0 flake checks"), because `vm.log` and `checks-rebuild.log` had just built the same derivations |
| tsc, `vp lint`, `vp fmt --check`, CLI runtime test | `linux/static.log` | 0 | |
| Crust update check (Q50) | `linux/crust-update-check.log` | 0 | no switch in 0.5.6 |
| Upstream searches (read-only) | `linux/upstream-search.log` | 0 | unchanged: Home Manager `master` `82ce401a` with `sleep 1`; undici#4405 open; pnpm#17750 fixed in v12.19.0 |
| Pins (Mac host): macOS 14.7.1, Nix 2.35.6, sandbox off | `darwin/pins.log` | 0 | |
| `packages.aarch64-darwin.os`, then `--rebuild` (last; unsandboxed) | `darwin/package-rebuild.log` | 0 | `1idr9z95…-os-0.0.0`, NAR `sha256-AfUUxkgpmzzZJbxyLr/faeKlG+NLRux6NypHjyxW5L4=` reproduced |
| `checks.aarch64-darwin.{os,os-smoke,os-closure,home-manager-fixtures}`, `--rebuild` | `darwin/checks-rebuild.log` | 0 | `PACKAGE_SMOKE_PASSED`, fixtures 30 PASS |
| `nix flake check -L` (Mac host) | `darwin/flake-check.log` | 0 | `all checks passed!` (cached, as on Linux) |
| Sync cases, darwin package (portable), Mac host | `darwin/sync-cases-package.log` | 0 | 22 PASS, no scratch left |
| Bind race, darwin package, Mac host | `darwin/bind-race-package.log` | 0 | 600/600 (winners 158/142, 155/145) |
| Tart VM | `darwin-tart/` | see Q51 | |
| Derivations unchanged by the evidence commit | `linux/same-drv.log` | 0 | |

Attempts: the first Linux `vm.log` (at `f7c5494`) exited 1 at once, because `--rebuild` needs an
existing output. The `nix flake check` that followed built the VM test (it passed), so the rerun
`--rebuild` really ran it. The logs of the whole green run at `f7c5494` were overwritten by the
rerun at `a626594`; the derivations are the same.

## Machines

- **Linux host.**
  - Store paths remain.
  - The pinned Postgres image was already present; the scratch hub container was removed
    (`with-sync-hub.sh`; `linux/hub-container-gone.log`).
  - The bind lock lived in each test's scratch HOME.
  - Cleanup: `/tmp/os-35-fix` (the fix-pass writer's) and this pass's `/tmp/os-nix-desktop-*`
    were removed (`linux/host-cleanup.log`).
  - Lingering, Home Manager, the user manager and the owner's Podman containers were not touched.
- **Mac host.**
  - Tart pulled the image to `~/.tart` and wrote its `~/Library` caches; `darwin-tart/vm-delete.log`
    removed them.
  - `final/mac-host-cleanup.sh` (`linux/mac-host-cleanup.log`, run over ssh) removed
    `/tmp/os-nix-desktop-*` and logged `tart list`, which was empty. `tart list` itself recreates
    `~/.tart` and `~/Library/Caches/org.cirruslabs.tart`, so the script removes them afterwards.
    It then shows nothing left: no Tart folders, tart process, probe state or LaunchAgent. The
    first run of that log removed `~/.tart` but missed the recreated cache folder; the logged rerun
    removed it.
  - Store paths remain (collectable).
  - No sudo, launchctl, Home Manager or dotfile change on the host.

# Fix pass: review findings and owner decisions Q43–Q48 (issue #35) — 2026-11-14

Applies the owner's decisions Q43–Q48 and the leftovers of the two reviews of `c3a1d57..9d9a032`.
Code commit `3c6d51c` (this pass's code commit; the two commits after it change only `evidence/` and
`README.md`, and the derivations are unchanged, `fix/linux/same-drv.log`). The final pass (top
section) changed the code again at `f7c5494`. Logs:
[2026-11-desktop/fix/](2026-11-desktop/fix/) — `linux/` (Linux host and NixOS VM, `linux-run.sh red|green`),
`darwin/` (Mac host, `darwin-run.sh`), `darwin-tart/` (throwaway Tart VM, `mac-sandbox.sh`). From this
pass on `log.sh` runs every command with `bash -o pipefail`, so the `exit` line is the tested command's.
Before it, nine logs recorded a filter's status (review N2): `package/{linux,darwin}/flake-check.log`,
`package/darwin/devshell.log`, `sync-run/{linux,darwin}/checks.log`, `sync-run/linux/vendored-harness.log`,
`mac-vm/linux/{checks,vm}.log`, `mac-vm/darwin/build.log`. Their content shows success; the final
checks below replace them.

The requirement-by-requirement result for #35 is the final-pass table in the
[README](../README.md#issue-35-requirement-by-requirement-final-pass-2026-11-14); this pass's table
was replaced by it.

## One-writer strategy (the probe's design)

The Sync prototype selected no single-writer strategy (`lifecycle.mjs` says "serialized workers";
the decision brief has no lock). The probe's own design, now in one place:

1. **State lock.** Every `sync run` holds `node:sqlite` `PRAGMA locking_mode=EXCLUSIVE; BEGIN IMMEDIATE`
   on `<state>/lock.sqlite` for its whole life. The kernel releases it on any exit, SIGKILL included.
   A second run on the same state is refused ("held by another sync run").
2. **Bind lock under HOME.** The same mechanism on one fixed file under HOME,
   `$HOME/.local/state/os/sync-bind.sqlite`, held (waiting up to 10 s) around the whole binding step: the
   overlap check of ancestors and descendants plus the identity and marker writes. Without it two runs
   with different state directories could bind one root, or `A` and `A/sub`, at the same moment. The
   lock is per home folder, not per user: `sync.ts` takes the path from `homedir()`, which follows
   `HOME`, so two runs with different `HOME` values do not exclude each other (the tests rely on this
   for their scratch HOME).
3. **Stored binding.** `<state>/identity.json` (realpath, device, inode, state id, state format) and
   `<root>/.os-sync-root.json` (state id and state identity). A later run accepts an alias only when
   the recorded path still resolves to the recorded device and inode and the root marker names this
   state.

This is a stand-in, not a selected design. The device number in (3) is barred by Q43: nothing Sync
stores may contain one. The replacement identity is designed with the Sync specification. The probe
builds no replacement.

## Q43: device numbers are not a stable identity (both platforms)

- macOS: in the Tart VM the APFS Data volume's `st_dev` changed on each of three boots
  (`16777230` → `16777228` → `16777229`, `mac-vm/darwin/identity-after-reboot.log`, `reenroll.log`,
  `reboot-reenrolled-2.log`); inodes stayed. Both the probe's binding and the prototype's own
  `dev:ino` records then refuse. **Reboot with a working replica on macOS: fails**, returned as a
  Sync specification condition.
- Linux: the NixOS VM's one virtio ext4 disk kept its device number across both reboots
  (`fix/linux/vm.log`, reboot subtests pass). Linux does not guarantee that either: btrfs subvolumes,
  device-mapper and several NVMe drives can renumber. The Linux reboot pass covers that one disk only.
- A new portable case simulates the change (same inode, other recorded device): it is refused, and a
  mutant comparing inodes only admits it (below).

## Q44: first-bind race fixed (bind lock under HOME)

`apps/cli/src/sync.ts` `bindExclusively()`; test `apps/cli/test/sync/bind-race.mjs`: two `sync run`
processes spawned in the same tick, with two fresh state directories, on one enrolled root
(`same-root`) or on enrolled `A` and `A/sub` (`nested`). Exactly one may run; the other must exit 78.

| Run | Log | Exit | Result |
| --- | --- | --- | --- |
| Pre-fix package `zj04biwv…` (`9d9a032`), 25 per variant (the spec review's count) | `linux/red-bind-race-prefix.log` | 1 | `nested`: both admitted 25/25. `same-root`: 0/25 admitted twice, but 25/25 "refusals" were an `ENOENT` crash on the shared `.os-sync-root.json.next` rename (exit 1), not a refusal; the review's 2/25 and 3/25 counted runs that escaped the crash |
| Final package `fafv9diw…`, Linux, 300 per variant | `linux/bind-race-package.log` | 0 | one admitted in 600/600; the other exited 78 with "bound to other replica state" (141/159 per side) or "inside / contains bound root" (148/152) |
| Final package `p823r5j1…`, Mac host, 300 per variant | `darwin/bind-race-package.log` | 0 | same, 600/600 |

300 per variant is meaningful against the pre-fix behaviour, which failed every iteration of both
variants. The split of winners shows the two runs really contend for the lock.

## Q45: stop during an in-flight hub submission (relabelled, prototype unchanged)

**Forced kill at the stop deadline plus safe recovery: pass. Graceful stop during an in-flight
submission: fails.** `fix/linux/vm.log` `stop-timeout`: `systemctl --user stop` returned after 10.33 s,
`Result=timeout`, `ExecMainStatus=9`; after restart the same request was accepted once (hub `4|4|0` →
`5|5|0`). The prototype's `recover()` is synchronous, so SIGTERM is not seen until the hub answers.
Production requirement: an in-flight submission must be abortable so a stop never waits for the hub.

## Q46: refusal exit status and idempotent `up`

- `sync run` exits **78** (`SYNC_REFUSAL_EXIT`, EX_CONFIG from sysexits.h; systemd shows
  `status=78/CONFIG`) for every actionable refusal: invalid or unknown settings, a missing or
  non-private secret file, an unenrolled root, missing root or state (lost state), newer or unknown
  state format, root/identity mismatch, overlapping roots and a duplicate writer. Other failures (a
  crash, the prototype's own errors, a bind lock held for more than 10 s) stay exit 1 and restartable.
  `up`/`down` errors stay exit 1. Code: `apps/cli/src/cli.ts`, `sync.ts`.
- The Linux unit sets `RestartPreventExitStatus=78` (`nix/home-manager.nix`; fixture check
  `Service.RestartPreventExitStatus=78`).
- Proof on Linux (`fix/linux/vm.log` `incompatible-state`): one refusal line, `ExecMainStatus=78`,
  `NRestarts=0`, `Result=exit-code`, still `failed` 12 s later (more than `RestartSec`); tree unchanged.
  Red without `RestartPreventExitStatus` (`linux/red-vm-no-restart-prevent.log`, exit 1): 5 refusals,
  `NRestarts=5`, `start-limit-hit`.
- macOS: launchd's `KeepAlive` cannot stop on an exit status, so a refusal is retried every ~10 s
  with one short log line each, bounded by the log retention. **Accepted** (Q46). `nix/darwin-vm.mjs`
  now expects 78 for refusals; it was not rerun (no Tart lifecycle run in this pass). The assertion
  compared against a bare `78`, while launchd prints `78: EX_CONFIG`; the final pass corrected and ran it.
- `os sync up` on Linux runs `systemctl --user reset-failed <unit>` before `start`. The VM test no
  longer calls `reset-failed` itself; a new subtest runs seven `down`/`up` cycles in 4.51 s
  (`up-down-cycles`, all active). Red without the reset (`linux/red-vm-up-no-reset-failed.log`, exit 1):
  the fourth `up` fails with "start of the service was attempted too often", `start-limit-hit`.
  The crash-loop subtest now starts through `up` (5 starts, gaps 5.31–5.52 s, `start-limit-hit`).
- Accepted numbers (Q46): `RestartSec=5`, 5 starts per 300 s, `TimeoutStopSec=10` / `ExitTimeOut=10`.

## Q47: macOS log retention and Home Manager's restart window

- The copytruncate retention agent is accepted; lines written between the copy and the truncate can
  be lost. This pass left "candidate" in `nix/darwin-vm.nix` and `nix/darwin-vm.mjs` (review
  non-blocking 5); the final pass removed both.
- Home Manager's `bootout`, `sleep 1`, `bootstrap` on macOS < 26 is accepted unpatched; the evidence
  stays (`mac-vm/darwin/main.log` `overlap-generation`; normal stop 23–35 ms, median 28 ms).
- Upstream search (`linux/upstream-search.log`, read-only): #8829 (closed by #9222), #9222 (merged,
  `bootout --wait`), #9585 (closed by #9587), #9586 (poll loop for every version, closed unmerged),
  #9587 (merged: `--wait` only on macOS 26+). `master` (`82ce401a`, 2026-11-10) still has the
  `sleep 1` branch, lines 383–393. No open issue covers macOS < 26. Ready-to-post draft, never posted:
  [fix/upstream-home-manager-draft.md](2026-11-desktop/fix/upstream-home-manager-draft.md).

## Q48a: network down at start on a non-loopback hub address (Linux VM)

Subtest "network down at start, non-loopback hub address" (`fix/linux/vm.log`). Fixture: the API
answers on `10.77.0.1:8788` in a network namespace behind the veth link `os-net0` (two socat services
joined by a Unix socket; the API itself listens on loopback only).

| Phase | Observation | Result |
| --- | --- | --- |
| Link down, then the `net` generation is activated | unit started, `After=` has no network target; `connection: unreachable`, `ENETUNREACH`, `NRestarts=0` | pass: no boot gate, no exit |
| Link up, SYNs to the hub dropped (iptables) | `error: "The operation was aborted due to timeout"`, `retryInMs: 4000`; 12 s later same PID, `NRestarts=0`; two "hub unreachable" lines in total (one per cause) | pass: probe timeout exercised, bounded backoff |
| `os sync down` right after a new probe opened its socket | 10.47 s, `Result=timeout`, `ExecMainStatus=9` | bounded by the 10 s deadline only; **graceful stop during a probe: fails** |
| Path restored | `connected`, release compatible, same PID, `NRestarts=0` | pass: recovery without restart |

Why the stop is slow: Node's `fetch` keeps an aborted connect open, and the process alive, until
undici's 10 s connect timeout (nodejs/undici#4405, open). `fix/linux/undici-abort.log` reproduces it
on the host with Node 26.13.0 / undici 8.12.2: the fetch rejects after 504 ms, the process exits
after 10529 ms. The VM shows two SYN-SENT sockets of the runner (an earlier timed-out probe's and the
new one). An unlogged earlier VM run measured 10.32 s with exit 130 just before the deadline. A fix
needs a workaround (exit explicitly after the lock is released, or a probe that destroys its socket);
returned to the owner, who chose the explicit exit (Q49). The final pass applied it: the same stop now
takes 0.24 s with exit 130 (top section). With a Tailscale peer offline (a hung connect, not a refusal) every stop
can take up to 10 s.

macOS: only the API-process outage was run (Tart stage). Interface-level loss on macOS was not run.
Tailscale itself is untested (accepted limit).

## Q48b: darwin build with the Nix sandbox on (Tart VM)

`fix/mac-sandbox.sh` in a fresh Tart VM (`macos-sonoma-base@sha256:e2ebdfc4…`, macOS 14.8.7), Nix
2.35.6 with `sandbox = true` and `sandbox-fallback = false` (`darwin-tart/vm-nix-install.log`). Source
`3c6d51c`; VM creation and Nix install ran from the same scripts before that commit (`pins.log` says
`source wip`). `shim.log` and `package-path-probe.log`, and the host's `darwin/net-canary.log` and
`darwin/shim-helper-probe.log`, ran the probe files as committed after `3c6d51c` (evidence only).

| Step | Log | Exit | Result |
| --- | --- | --- | --- |
| Separate fetch: every input derivation of the package (dependency FOD `y5rq8…`, Node, pnpm, hooks) | `inputs.log` | 0 | same FOD path as the host. The logged run is a cache replay (about 1 s): the real fetch ran in an unlogged earlier run in the same VM (review non-blocking 3) |
| Network canary in the sandbox (positive control outside: HTTP 200) | `canary.log` | 1 (expected) | `curl: (6) Could not resolve host` |
| `packages.aarch64-darwin.os` (drv `48rldyh6…`, the host's drv) | `package.log` | **1** | `node_modules/.bin/crust: line 30: sed: command not found`, then `cd: : No such file or directory` |
| `checks.aarch64-darwin.{os,os-smoke,os-closure,home-manager-fixtures}` | `checks.log` | 1 | all depend on the package |
| What the shim sees | `shim.log`, `package-path-probe.log` | 0, 1 | see below; both ran after the switch to `sandbox = relaxed` (their headers say so); same result |
| Once with `sandbox = relaxed` | `package-relaxed.log` | 1 | same failure (relaxed only unsandboxes `__noChroot` derivations) |
| VM and image deleted; `tart list` empty; `~/.tart` and Tart's `~/Library` caches removed | `vm-delete.log`, `darwin/host-cleanup.log` | 0 | |

Exactly what fails: the `apps/cli/node_modules/.bin/crust` shim that pnpm 12.9.0 generates runs under
`#!/bin/sh` (not patched; `/bin/sh` is in the darwin sandbox: macOS bash 3.2.57). Its `run_helper`
calls `command -p sed` when `command -p -v sed` succeeds. Bash 3.2 answers `command -p -v` from PATH
(stdenv's gnused), but `command -p sed` searches `/usr/bin:/bin`, which the sandbox denies
(`ls /usr/bin/sed`: Operation not permitted). The shim's `basedir` comes out empty. Upstream:
pnpm/pnpm#17750 (closed), fixed by pnpm/pnpm#17757, first released in pnpm 12.19.0; the locked
Nixpkgs ships 12.9.0. Calling crust without the shim or patching the shim would be a workaround; not
done. **Returned to the owner** (for example: a Nixpkgs pin with pnpm ≥ 12.19.0).

The unsandboxed Mac host build works and is reproducible (`darwin/package-rebuild.log`), but it is not
isolated: a build there reaches the network (`darwin/net-canary.log`, exit 0; Crust printed
"Update available 0.5.6 → 0.6.0" in the package build, which takes a registry query) and the shim runs the host's `/usr/bin/sed`
(`darwin/shim-helper-probe.log`). On Linux the same canary fails in the sandbox
(`linux/net-canary.log`, exit 1) and the shim takes `sed` from PATH (`linux/shim-helper-probe.log`).
`flake.nix` no longer says the smoke check runs without network on every system.

## Q48c: sleep/wake stays manual (not run)

- Linux: `nix/linux-sleep-wake.sh`: transient `systemd-run --user` unit with the module's properties
  (now including `RestartPreventExitStatus=78` and `UMask=0077`), scratch root, state and HOME, offline.
- macOS: new `nix/darwin-sleep-wake.sh`: a temporary gui-domain LaunchAgent with the module's keys
  bootstrapped from a plist in a scratch directory (nothing in `~/Library/LaunchAgents`), booted out
  at the end.
- Both are syntax-checked (`bash -n`, shellcheck) and print what to expect. They were not run.

## Q48d: accepted limits

- macOS conflicted work, accepted submissions and "no remote mutation under a mismatched release":
  Linux only; the VM cannot run the prototype hub's container.
- Tailscale itself: untested.

## Review leftovers

| Item | Change | Proof | Exit |
| --- | --- | --- | --- |
| N1: recorded path still resolves | new case: rename the root and its settings, expect "moved or replaced" | `linux/red-mutant-recorded-path.log` (mutant admits: `sync: running`, then fails) | 1 |
| N1: marker state id for a bound state | new case: drop the marker, bind a fresh state, start the first | `linux/red-mutant-marker-state-id.log` (mutant admits, exit 130 instead of 78) | 1 |
| N1: device half | new case: same inode, recorded device + 1 (the macOS reboot shape) | `linux/red-mutant-device.log` (inode-only mutant admits) | 1 |
| Refusal exit status in the cases | every `sync run` refusal expects 78 | `linux/red-sync-cases-prefix.log` (pre-fix package: `1 !== 78` at the first refusal) | 1 |
| `sync status` without `systemctl` | `command()` maps ENOENT to an unavailable service | `linux/red-mutant-status-no-systemctl.log` (`Cannot read properties of undefined (reading 'trim')`) | 1 |
| Header comment "only sync run loads the prototype" | now says `sync status` loads it read-only | `apps/cli/src/sync.ts:1-3` | — |
| N5: secret-scan fallback | `|| nix build …` dropped; header says the Linux scan covers evaluation only (the sandbox hides `/tmp`) | `linux/secret-scan.log`: 3635 paths, none found | 0 |
| Rollback with conflicted work | conflict subtest moved before the rollback | `vm.log` `rollback`: `0.0.0` again, outbox and note unchanged, `conflicts: 1`, working file differs; hub `6|7|1` throughout. "Pending" there was only the working file: `pending.outbox` was 0 from the mismatch step on, so the mismatch's "hub unchanged" held trivially and "submission resumes after the update" had no proof at `3c6d51c` (review non-blocking 2, O1, O2). The final pass reorders the subtests | 0 |
| `vite.config.ts` "vendored (unmodified)" | now: byte-identical except `lifecycle.mjs`'s guard and exports | — | — |

In the rollback subtest the newer save stays in the working file: the prototype admits no new capture
while a conflict awaits review, so "pending" there is the working file differing from the baseline, not
an outbox entry. Capture while paused is still shown by the process-level hub case
(`linux/sync-cases-package.log`).

## Final checks at `3c6d51c`

| Check | Log | Exit | Result |
| --- | --- | --- | --- |
| Pins: Nix 2.35.6, sandbox on; dev shell Node 26.13.0, pnpm 12.9.0 (native binary, references glibc, gcc-lib, bash only); dependency fetch runs Nixpkgs' `pnpm.nodejs-slim` 24.21.0; package build and runtime Node 26.13.0 | `linux/pins.log` | 0 | |
| `packages.x86_64-linux.os` built, then `--rebuild` | `linux/package-rebuild.log` | 0, but not the rebuild's: the `exit` line is the trailing `nix path-info \| grep`'s (review B1); the content shows the rebuild | `fafv9diw…-os-0.0.0`, NAR `sha256-QIm4xg8U…GcY=` reproduced; superseded by `final/linux/package-rebuild.log` |
| `packages.aarch64-darwin.os` on the Mac host, then `--rebuild` (unsandboxed) | `darwin/package-rebuild.log` | 0, same caveat (B1) | `p823r5j1…-os-0.0.0`, NAR `sha256-7aNh7+45…RHM=` reproduced; superseded by `final/darwin/package-rebuild.log` |
| Sync cases, Linux package with the real prototype hub | `linux/sync-cases-package.log` | 0 | 25 PASS |
| Sync cases, darwin package on the Mac host (portable) | `darwin/sync-cases-package.log` | 0, but the `exit` line is a trailing `echo`'s (B1); `SYNC_CASES_PASSED` shows the pass | 22 PASS; superseded by `final/darwin/sync-cases-package.log` |
| Bind race, both hosts | `linux/`, `darwin/bind-race-package.log` | 0, 0 (the darwin one is a trailing `echo`'s, B1; `BIND_RACE_PASSED` shows the pass) | 600/600 each; superseded by `final/{linux,darwin}/bind-race-package.log` |
| `checks.x86_64-linux.linux-vm` (`--rebuild`) | `linux/vm.log` | 0 | 23 subtests |
| `nix flake check -L --all-systems` (Linux) | `linux/flake-check.log` | 0 | `all checks passed!` |
| `nix flake check -L` (Mac host) | `darwin/flake-check.log` | 0 | fixtures 30 PASS |
| Fixtures secret scan (Linux, evaluation scope) | `linux/secret-scan.log` | 0 | none found |
| tsc, `vp lint`, `vp fmt --check`, CLI runtime test | `linux/static.log` | 0 | |
| Scratch hub container gone; host state | `linux/hub-container-gone.log`, `linux/host-check.log`, `darwin/host-cleanup.log` | 0 | no probe container, unit, `~/.config/os`, `~/.local/state/os`, Tart folder or `/tmp/os-nix-desktop-*`; but the writer's Linux scratch `/tmp/os-35-fix/` stayed (review non-blocking 4; removed in the final pass) |

VM values (`fix/linux/vm.log`): stop with pending work 0.25 s; SIGKILL restart 5.16 s; seven
`down`/`up` cycles 4.51 s; crash loop 5 starts, gaps 5.31–5.52 s; forced kill 10.33 s then accepted once;
conflict `6|7|1` kept through `down` (0.25 s) and SIGKILL; mismatch: hub unchanged (trivially: nothing
was pending, see the rollback row above); update runs `0.0.1`, compatible; rollback as above; newer state one refusal, exit 78, no restart; network subtest
as above; 236 journal entries, 87 of them the runner's own lines; reboots with and without lingering
as before.

Attempts kept: `darwin/attempt1-host-cleanup-zsh.log` (exit 1: zsh on the Mac host parsed `==`; the
`/tmp` scratch was already removed; rerun with bash: `darwin/host-cleanup.log`).
`linux/red-vm-up-no-reset-failed.log` was first written by a mutant whose `sed` program had quotes that
broke it (the VM build was a cached no-op); the logged run is the corrected one. The first green
`vm.log` was a cache hit for the same reason; the logged one used `--rebuild`.

## Machine changes in this pass

- Linux host: store paths; scratch under `/tmp/nix-shell.*` (removed by the scripts); the pinned
  Postgres image (already present). No user unit, lingering, Home Manager or dotfile change; the bind
  lock lived in each test's scratch HOME.
- Mac host: Tart 2.30.0 pulled the image to `~/.tart` and wrote `~/Library/Caches/org.cirruslabs.tart`
  and `~/Library/HTTPStorages/org.cirruslabs.tart`; all three were removed at the end and `tart list`
  is empty (`darwin-tart/vm-delete.log`). Store paths remain (collectable). No sudo, launchctl,
  Home Manager or dotfile change.

# macOS supervised lifecycle in a Tart VM (issue #35, stage: mac-vm) — 2026-11-13

Activates Home Manager generations of `homeManagerModules.default` for the user `admin` of a
throwaway Tart macOS VM and drives the real gui-domain launchd. The VM ran on the owner's Mac
(Apple M1 Max, macOS 14.7.1). On the host only scratch files in `/tmp/os-nix-desktop-*`, `nix`
and the pinned Tart ran; no sudo, launchctl, Home Manager or dotfiles. Tart itself wrote
`~/Library/Caches/org.cirruslabs.tart` and `~/Library/HTTPStorages/org.cirruslabs.tart`, which this
stage left behind (absent at the start of the fix pass, which removes them after its own run). Source commits:
`874612c` (driver), `10d8d05` (`sync down`/`up` fix), `0c074b5` (cleanup split; final VM run),
`e847c48` (Linux regression runner; Linux run), `24b9d39` (reboot identity check). Logs:
[2026-11-desktop/mac-vm/](2026-11-desktop/mac-vm/) (`mac-run.sh`, `mac-reboot-identity.sh`,
`mac-cleanup.sh`, `linux-run.sh`), each starting with the exact command and ending with
`exit <status>`.

## What was added

- `nix/darwin-vm.nix`: generations for `admin` (`off` = CLI only, `on`, `config` = changed
  `hub.url`, `update` = the `0.0.1` package, `retention` = `config` with a 2048-byte, 10 s log
  bound), the API stand-in and Node. No `hub.prototypeHub`: the prototype hub needs Docker or Podman,
  and this VM cannot run one (an M1 host on macOS 14 has no nested virtualization).
- `nix/darwin-vm.mjs`: the driver, run in the VM over ssh as `admin` (phases `main`, `logout`,
  `boot`, `prelogin`, `scan`, `identity`, `reenroll`; `OS-SYNC-MAC` lines).
- `nix/os-next.nix`: the `0.0.1` fixture, moved out of `nix/linux-vm.nix` (the Linux VM derivation
  is unchanged).
- `evidence/2026-11-desktop/mac-vm/`: `tart.sh` (Tart from Nixpkgs `b6018f87`), `vssh.sh`,
  `vm-fixtures.nix`, and the runners.
- `apps/cli/src/sync.ts` (`10d8d05`): on macOS `sync down` now waits until launchd drops the
  service, up to 15 s (ExitTimeOut 10 s plus a margin), and fails with an actionable error after
  that. `sync up` refuses while the service is still listed as `SIGTERMed`. Linux is unchanged:
  `systemctl --user stop` already waits (`hm-linux/linux/vm.log` `down-0`: `ActiveState=inactive`,
  `ExecMainStatus=130` when `down` returns; same in `mac-vm/linux/vm.log`).

Test plumbing, not product: the VM's image-default password `admin` (sshpass, then a scratch key;
`sysadminctl -screenLock`); `sudo launchctl asuser 501 … launchctl setenv` for the fault variable
(from ssh, `launchctl setenv` does not reach the gui domain); SIGSTOP to stand in for a slow stop;
test-only enrollment (`nix/linux-vm-helper.mjs enroll`, as in the Linux VM); the newer state format.

## Results

| Check | Log | Exit |
| Pins, VM image digest, Tart 2.30.0 | `darwin/pins.log`, `vm-create.log`, `vm-run.log`, `vm-ssh.log` | 0 |
| Nix 2.35.6 in the VM (official multi-user installer, script SHA-256 checked) | `darwin/vm-nix-install.log` | 0 |
| Build in the VM: package `knmf488b…-os-0.0.0`, `x4xz0l3x…-os-0.0.1`, API stand-in, 5 generations | `darwin/build.log` | 0 |
| Red: `down`/`up` before the fix (`874612c`, package `ba67iyl1…`) | `darwin/red-down-no-wait.log` | 1: `down` returned in 0.09 s with the agent still listed (`SIGTERMed`); `up` then printed "loaded" and nothing ran after the teardown |
| `main`: 22 subtests | `darwin/main.log` | 0 |
| `logout`: `sudo launchctl bootout gui/501`, then `launchctl reboot logout` | `darwin/logout.log` | 0 |
| Reboot with auto-login | `darwin/reboot-autologin.log` | 1: the replica refuses (root identity, below) |
| Reboot without auto-login | `darwin/reboot-no-autologin.log` | 0 |
| Reboot with auto-login again | `darwin/reboot-login-again.log` | 1: same refusal |
| Root identity after reboot | `darwin/identity-after-reboot.log` | 0 |
| Re-enroll, reboot twice | `darwin/reenroll.log`, `reboot-reenrolled-1.log`, `reboot-reenrolled-2.log` | 0, 1, 0 (the `boot` phase fails in both reboot logs; log 2 ends with `stat`/`cat`, which succeed) |
| Login without reboot after re-enrollment: API absent, then recovery | `darwin/relogin-after-reenroll.log` | 0 |
| Secret scan in the VM | `darwin/secret-scan.log` | 0, none found |
| VM and image deleted; host scratch removed; `tart list` empty; no `~/.tart` | `darwin/vm-delete.log`, `darwin/host-cleanup.log` | 0 |
| Linux regression at `e847c48`: `checks.x86_64-linux.{os,os-smoke,os-closure}` | `linux/checks.log` | 0 (package `zj04biwv…-os-0.0.0`) |
| Linux: sync cases on the package with the real prototype hub | `linux/green-package.log` | 0, 22 PASS |
| Linux: `checks.x86_64-linux.linux-vm` | `linux/vm.log` | 0 |
| tsc, `vp lint` and `vp fmt --check` (changed files), CLI runtime test | `linux/static.log` | 0 |

What the VM showed (`main.log` unless named):
- Graphical session: `gui/501` is `type = login`, `admin` owns the console, auto-login is on.
  APFS is case-insensitive.
- Absent agent (`off`): `up` exits 1 "…dev.os.sync.plist is not installed; enable Sync in Home
  Manager and activate. Not starting a fallback process."; nothing runs; status `service: absent`.
- Activation (`on`) bootstraps `dev.os.sync` and `dev.os.sync.log-retention` into `gui/501` from
  ssh. Home Manager wraps the argv as `/bin/sh -c "/bin/wait4path /nix/store && exec …"`; the PID
  is the `os sync run` process. With the API absent: running, `connection: unreachable`. Log dir
  `drwx------`, `sync.log` `-rw-------`.
- `down` twice: unloaded, process gone when `down` returns (0.2 s, then 0.09 s no-op); after 15 s
  still nothing (KeepAlive does not respawn a booted-out job); plist kept; status `stopped`
  (recorded), `not-loaded`. `up` twice: one PID.
- Same generation while running: "already up-to-date", same PID. After `down`: "up-to-date but not
  loaded", and activation loads it again.
- Crash loop (prototype fault `capture-written`): spawns 10.07–10.32 s apart for 45 s, last signal
  `Killed: 9`, no outbox entry; launchd keeps going (no start limit). Fault cleared: the edit is
  captured once (`local-0`).
- API appears: `connected`, release compatible, same PID and run count. API gone: one "hub
  unreachable" line in 12 s, no exit.
- Foreground duplicate on the same settings and on `/Users/admin/ATLAS` + `…/os/SYNC`: both exit 1
  "held by another sync run"; same PID; tree unchanged.
- Changed generation: new PID on the new settings file; "stopped; local work preserved" before
  the next "running"; no "held by another".
- Slow stop (SIGSTOP): `down` returns after 10.19 s, when launchd killed the process at ExitTimeOut;
  agent unlisted. `up` during an outside teardown exits 1 "gui/501/dev.os.sync is still stopping;
  run `os sync up` again once it has exited"; the teardown ends after 10.13 s with nothing loaded;
  the next `up` loads it.
- Normal stop, `launchctl bootout` to process exit, 10 runs: 23–35 ms (median 28 ms).
- Changed generation while the old process is stopped: Home Manager's activation exits 1 ("Failed
  to start agent … I/O error (code 5)", restore fails the same way); after the kill at 9.03 s
  nothing is loaded. The next activation loads it. Never two writers.
- Offline stop with a pending capture and a newer save: `down` 0.23 s; outbox and `note.md`
  unchanged; restart keeps `pending.outbox: 1`, working file differs. SIGKILL: KeepAlive respawn
  after 10.18 s, outbox unchanged. SIGTERM outside `down` (`launchctl kill`): exit 130 and KeepAlive
  respawns after 10.18 s, so stopping must go through `bootout`.
- API `0.0.1` vs CLI `0.0.0`: reason "…remote synchronization paused"; the working file stays
  writable. Update generation runs `x4xz0l3x…-os-0.0.1`, compatible. All generations stay in the
  profile and as GC roots. Rollback to `config`: `0.0.0` again, paused; outbox, note and
  `identity.json` unchanged (tree hash).
- Newer state (`stateFormat: 2`, fixture): refused every 10.1–10.3 s ("…newer than this build
  supports (1); … nothing was changed"), tree unchanged, never stops.
- Disablement (`off`): both agents booted out and their plists removed, no process; Atlas and
  state unchanged; status `absent`, pending kept.
- Retention (`retention`, Sync agent untouched, same PID): `sync.log` grew to 2071 bytes, the
  retention agent copied it to `sync.log.1` (2071 bytes, `-rw-------`) and truncated it; the
  runner's next line landed at offset 0, no NUL bytes (launchd's descriptor appends).
- Screen lock (`sysadminctl -screenLock immediate`, `pmset displaysleepnow`;
  `CGSSessionScreenIsLocked` true): same PID after 20 s, status fresh.
- Logout, both ways (`logout.log`): the gui session ends at once, the runner logs "stopped; local
  work preserved", auto-login starts a new session after 2.9–4.0 s and the agent after 6.6–7.7 s.
- Without auto-login (`reboot-no-autologin.log`): no `gui/501`, no `sync run`, nobody logged in;
  `up` exits 1 "no gui/501 login session; log in graphically. Not starting a fallback process.";
  status `service: unavailable`.
- Login after re-enrollment (`relogin-after-reenroll.log`, logout without reboot): the agent runs
  offline, then connects when the API starts, same PID, `runs = 1`.
- Secret scan (`secret-scan.log`): random token bytes made in the VM are absent from
  `~/Library/Logs/os`, `~/.config/os`, `~/.local/state/os`, `~/atlas`, `~/Library/LaunchAgents` and
  the 101 store paths (254700 KiB) of the generations' closures; positive control first; no
  document text in the logs.

Durability scope: as in the Linux stages, the claims are what the vendored prototype code does
under real stop, kill and restart. The loop, status, up/down, plists and retention are supervisor
wiring.

## Findings returned to owner

1. **The stored root identity does not survive a reboot on macOS.** APFS device numbers are
   assigned at mount. Here the Data volume was `16777230` before the first reboot, then
   `16777228`, then `16777229` (`identity-after-reboot.log`, `reenroll.log`, the `stat` at the end
   of `reboot-reenrolled-2.log`). Inodes stayed the same. The probe's binding (`identity.json`
   `root.dev`) and the vendored prototype's own records (`outbox.json`/`baseline.json`
   `"root":"dev:ino"`, checked by its `outbox()`: "outbox root mismatch") both use `st_dev`. After each of
   the three reboots of this VM `sync run` refused ("…is a different, moved or replaced directory").
   It writes nothing, and KeepAlive retries every 10 s. How often real hardware renumbers is not
   measured. The Linux VM reboot (one virtio ext4 disk) did not hit this; Linux does not guarantee
   stable device numbers either. Owner decision Q43 (fix pass): nothing Sync stores may contain a
   device number; the replacement identity is designed with the Sync specification.
2. **Home Manager's LaunchAgent restart on macOS < 26 is bootout, `sleep 1`, bootstrap.** Pinned
   Home Manager `b787c48e`, `modules/launchd/default.nix` lines 383–393: `bootout --wait` only when
   `sw_vers` ≥ 26, otherwise `bootout` then `run sleep 1`. A stop under 1 s works
   (changed-generation activation, `main.log` `activate-config`). A stop over 1 s makes the
   activation exit 1 (I/O error 5, the restore fails too) and leaves Sync unloaded until the next
   activation or `os sync up` (`main.log` `overlap-generation`). Normal stop: 23–35 ms. A stop
   blocked in a hub submission can take up to the 10 s deadline (Linux `hm-linux` bounded stop).
   Options, not built: run `os sync down` before `home-manager switch`; macOS 26, where
   `bootout --wait` is used; an upstream Home Manager change to wait for removal; or accept it,
   since the next activation or `up` recovers and two writers never run. Not patched here.
   Accepted unpatched (Q47); upstream search and a ready-to-post draft in the fix pass.
3. **launchd has no start limit.** Crashes, refusals of newer state and the identity refusal above
   respawn every 10 s forever, adding a 219-byte log line per identity refusal (about 1.9 MB a day). Systemd stops after 5. Accepted
   (Q46); on Linux refusals now exit 78 and are not restarted (fix pass).
4. **Log retention.** The copytruncate agent works as designed here; accepted (Q47). Lines
   written between the copy and the truncate can be lost.

## Not run

- macOS conflicted work, accepted submissions and "no remote mutation under a mismatched release":
  they need the prototype hub, which needs a container runtime the VM cannot run (no nested
  virtualization on this host). Covered on Linux (`hm-linux`); on macOS only the release gate
  report and the editable working file. Accepted as Linux-only (Q48d).
- Reboot with a working replica: fails (finding 1). Login start, offline start and later
  recovery are shown after logout/login instead.
- Sleep/wake (a VM cannot show host sleep): manual, not run. The fix pass adds
  `nix/darwin-sleep-wake.sh` (a temporary agent from a scratch plist). With Sync enabled through
  Home Manager the same can be done by hand: `launchctl print gui/$(id -u)/dev.os.sync | grep -E 'pid|runs'` and
  `os sync status --config ~/.config/os/sync.json`; `pmset sleepnow`; wake and unlock; repeat both
  and `tail ~/Library/Logs/os/sync.log`; `pmset -g log | grep -E ' (Sleep|Wake) '`. Expected: same
  PID and run count, at most one "hub unreachable" line, then "hub connected", pending unchanged.
- Network interfaces going away on macOS (only the API process was absent; Linux in the fix pass).
  Tailscale: untested (accepted limit).

## Attempts and dev runs

- Exploration and the red ran on a first VM, deleted before the final run
  (`darwin/dev-vm-delete.log`). Only the red is logged from it.
- `darwin/attempt1-relogin-quoting.log` (exit 126): host-side quoting; nothing ran in the VM.
- `darwin/attempt1-host-cleanup-zsh-glob.log` (exit 1): zsh stopped on an unmatched glob after
  `rm -rf /tmp/os-nix-desktop-*` had run. The scratch was already gone. An earlier try that
  stopped at the same point was overwritten by this log. Rerun with bash: `host-cleanup.log`.

## Platforms

| | Mac host | Tart VM | Linux host |
| OS | macOS 14.7.1 (23H222), Apple M1 Max, 64 GB | macOS 14.8.7 (23J520), 8 vCPU, 16 GiB, APFS case-insensitive | NixOS, Linux 6.18.36 |
| Image | — | `ghcr.io/cirruslabs/macos-sonoma-base@sha256:e2ebdfc4…5d18f49` | — |
| Tart | 2.30.0 from Nixpkgs `b6018f87` | — | — |
| Nix | 2.35.6 | 2.35.6, multi-user, sandbox off | 2.35.6 |
| Nixpkgs / Home Manager | — | `f9a75f41` / `b787c48e` | same |
| Package | — | `knmf488b…-os-0.0.0`, `x4xz0l3x…-os-0.0.1`, Node 26.13.0 | `zj04biwv…-os-0.0.0` |
| Supervisor | — | launchd `gui/501`, auto-login | systemd 262 user manager (NixOS VM) |

# Home Manager module and Linux supervised lifecycle (issue #35, stage: hm-linux) — 2026-11-13

Adds `homeManagerModules.default`, its evaluation fixtures (`checks.<system>.home-manager-fixtures`)
and a lifecycle test in a throwaway NixOS VM (`checks.x86_64-linux.linux-vm`) that activates Home
Manager generations for a normal user and drives the real systemd user manager. Source commits
`4e3d06f`, `a78f8b1` (test race fix); final Linux evidence ran on `a78f8b1`, Mac evidence on
`a834a6f` (same `nix/` files). Logs: [2026-11-desktop/hm-linux/](2026-11-desktop/hm-linux/)
(`linux-run.sh`, `darwin-run.sh`), each starting with the exact command and ending with `exit <status>`.
Nothing ran against the host's user manager, Home Manager, lingering or dotfiles; on the Mac only
`nix eval`/`nix build` in `/tmp/os-nix-desktop-*` (removed afterwards). macOS launchd behavior is
the Tart stage.

## What was added

- `nix/home-manager.nix` (`homeManagerModules.default`), options under `programs.os`:
  `enable` (installs `package`, default `self.packages.<system>.os`), `settings` (free-form JSON,
  written to `~/.config/os/sync.json` when non-empty; no Nix copy of the schema, `os` validates it),
  `sync.enable`, and `sync.macosLog.{maxBytes,checkInterval}`. Settings holding a Nix path or a string
  with store context are refused at evaluation, before anything is generated (a Nix path would be
  copied into the store). The module never sets lingering or global Home Manager options.
- Linux, `sync.enable`: user unit `os-sync.service`, `ExecStart=<package>/bin/os sync run --config
  <store settings file>` (the state path is inside that file; the CLI has no separate flag),
  `Restart=on-failure`, `RestartSec=5`, `StartLimitIntervalSec=300`, `StartLimitBurst=5`,
  `SuccessExitStatus=130`, `KillMode=mixed` (SIGTERM to the runner only, so it finishes its
  synchronous tick, as launchd does; SIGKILL to the group at the deadline), `TimeoutStopSec=10`,
  `UMask=0077`, `WantedBy=default.target`, no network ordering. Logs go to the user journal.
- macOS, `sync.enable`: gui-domain LaunchAgent `dev.os.sync` (same argv, `RunAtLoad`, `KeepAlive`,
  `LimitLoadToSessionType=Aqua`, `ProcessType=Background`, `ThrottleInterval=10`, `ExitTimeOut=10`,
  `Umask=077`, stdout/stderr to `~/Library/Logs/os/sync.log`), an activation step that creates that
  directory 0700, and a retention agent `dev.os.sync.log-retention` (every 600 s, store
  script: when `sync.log` exceeds 1 MiB, copy it to `sync.log.1` and truncate in place; files 0600),
  accepted by the owner in the fix pass (Q47). Lines written between the copy and the truncate are
  lost. Rejected: newsyslog (renames, so a running agent keeps writing to the rotated file) and
  unified logging (not user-private files). Its O_APPEND assumption and bound are for the Tart stage.
- `nix/home-manager-fixtures.{nix,py}`: real Home Manager generations for CLI-only, Sync disabled,
  Sync enabled (common module with `mkDefault` values plus a host module overriding `hub.url`) and an
  unknown settings key; two refused fixtures (secret as a Nix path, secret as a store string).
  Eval-time assertions (so evaluating the other system's check runs them), then a native build
  that inspects the rendered unit/plist/settings and runs the packaged `os` on the generated files.
- `nix/linux-vm.{nix,py}`, `nix/linux-vm-helper.mjs`, `nix/api-stand-in.nix`: the VM test. Fixtures,
  not module behavior: the #32 API built with its own `vp pack` (called directly) and run from the
  build tree's `node_modules` (`pnpm deploy` needs registry metadata), the Sync prototype's scratch
  hub (same pinned Postgres digest via `dockerTools.pullImage`, rootless Podman, `--network none`),
  test-only enrollment, a `0.0.1` package built by patching the release constant, and a unit
  `Environment` that lets the prototype reach Podman.
- `nix/home-manager-secret-scan.sh`, `nix/linux-sleep-wake.sh` (not run, see below).
- Home Manager input pinned in `flake.lock`: `b787c48e` (2026-11-04, release 26.11), following the
  locked Nixpkgs `f9a75f41`.

## Results

| Check | Log | Exit |
| --- | --- | --- |
| Pins: HM/Nixpkgs locks, systemd 262, Podman 6.1.4, VM kernel 6.18.60, Node 26.13.0, `nix flake show` | `linux/pins.log` | 0 |
| `checks.x86_64-linux.home-manager-fixtures` (rebuilt): 11 eval expectations, 27 PASS | `linux/fixtures.log` | 0 |
| `checks.aarch64-darwin.home-manager-fixtures` evaluated on Linux: drv `gyd4pw1w…`, expectations, agent configs | `linux/darwin-eval.log` | 0 |
| Same check on the Mac host: same drv `gyd4pw1w…`, expectations, refusals | `darwin/eval.log` | 0 |
| Same check built on the Mac host (rebuilt): rendered plists, 30 PASS | `darwin/fixtures.log` | 0 |
| Secret path / store string refused, both systems | `linux/refused.log` | 0 |
| Red: refusal removed: the Nix path reaches `toJSON` (blocked only by pure evaluation here) | `linux/red-fixtures-no-refusal.log` | 1 |
| Secret scan, Linux: random bytes at the referenced path; 3635 store paths (694 MiB: drv closure, fixture closures, output) and the build log; positive control. The sandboxed build cannot read `/tmp`, so this covers evaluation only | `linux/secret-scan.log` | 0, none found |
| Secret scan, Mac host: 2308 store paths (263 MiB) | `darwin/secret-scan.log` | 0, none found |
| `checks.x86_64-linux.linux-vm`, 21 subtests, 253 s | `linux/vm.log` | 0 |
| Red: no `SuccessExitStatus=130`: `down` leaves the unit `failed` (`exit-code`) | `linux/red-vm-no-success-exit-status.log` | 1 |
| Red: no `RestartSec`: crash loop restarts 0.33–0.50 s apart | `linux/red-vm-no-restart-sec.log` | 1 |
| Red: no `StartLimit*`: the crash loop never stops (timed out after 120 s) | `linux/red-vm-no-start-limit.log` | 1 |

Fixture checks on both systems: CLI-only installs the selected package with no unit/agent and no
settings file; Sync disabled writes settings but no service; the host override wins over the common
`mkDefault` and other common values stay; the secret file stays a path string; the service argv is
the same package as `home-path/bin/os`; no skill is linked into any agent configuration; `os`
accepts the generated file (stops at the absent token) and refuses the unknown key (`Expected no
excess property`), so validation is the CLI's, not Nix's.

VM (NixOS, systemd 262 user manager, user `alice`, `<generation>/activate` as alice; values from
`OS-SYNC-VM` lines in `linux/vm.log`):
- Absent service: CLI-only generation, `os sync up` exits 1 "os-sync.service is not installed;
  enable Sync in Home Manager and activate. Not starting a fallback process."; nothing started;
  `status` reports `service: absent`.
- Install/activation: Home Manager (sd-switch) prints "Starting units: os-sync.service"; the unit
  has no network ordering (`After=basic.target app.slice -.mount`); with the API absent it runs,
  `connection: unreachable`, the first capture pending.
- `down` twice: inactive, `ExecMainStatus=130`, `Result=success`, `UnitFileState` still enabled;
  `up` twice: one new PID. Status after `down`: lifecycle `stopped` (recorded), pending kept.
- Same generation while running: no restart. Same generation after `down`: sd-switch starts it
  again ("Starting units"), i.e. activation restores declared enablement.
- API appears later: the pending capture is submitted (hub `2|2|0`), no restart; API stopped
  again: one "hub unreachable" line in 12 s of backoff, same PID, `NRestarts=0`.
- Service vs foreground on the same settings: the foreground run exits 1 "held by another sync
  run"; same MainPID, Atlas/state bytes unchanged.
- Changed configuration: sd-switch "Stopping/Starting units"; the new PID's argv has the new
  settings path; the old PID logged "stopped; local work preserved" before the new one started; no
  "held by another" anywhere.
- Offline stop with pending work: 0.24 s, exit 130, outbox bytes identical before/after restart.
- SIGKILL: restart after 5.17 s, `NRestarts=1`, outbox identical.
- Crash loop (prototype fault `capture-written` via `systemctl --user set-environment`): 6 starts,
  gaps 5.34–5.50 s, then `start-limit-hit`; status: `service: failed`, lifecycle not running. After
  clearing the fault the prototype captured the current bytes (its rule) and the hub accepted them.
- Stop during an in-flight hub submission: a hub session locks the receipts table, so the
  prototype's synchronous submission blocks; `systemctl --user stop` returns after 10.15 s,
  `Result=timeout`, SIGKILL. After restart the same request is accepted once (hub `4|4|0` →
  `5|5|0`). Forced kill at the deadline plus safe recovery: pass; graceful stop: fails (Q45).
- Mismatch, update, rollback: API `0.0.1` with CLI `0.0.0`: status gives the reason, an edit is
  captured, hub unchanged (`5|5|0`). Activating the `0.0.1` generation restarts the service on the
  new package (argv) and the capture is accepted (`6|6|0`). All four generations stay in the profile
  and as GC roots. Re-activating the `0.0.0` generation: old package running, outbox and note
  unchanged, paused again (mismatch). Newer state (`stateFormat: 2`, written by the test): every
  start refuses with "has format 2, newer than this build supports (1) … nothing was changed",
  bytes unchanged, 5 restarts then `start-limit-hit`.
- Conflicted work (another replica's revision on the hub, then a local edit): conflict recorded
  (hub `7|8|1`); offline `down` 0.26 s and SIGKILL restart keep the outbox bytes, the newer
  working-file save and the conflict.
- Persistent disablement: activating the Sync-off generation stops and removes the unit
  (`LoadState=not-found`); Atlas and state bytes unchanged; status shows `absent` and the conflict.
- Logs: 207 journal entries for the unit over the whole test, 60 of them its own output (one line
  per state change); none contains the token (compared inside the VM), and none of the document
  texts. The token is also absent from `~/.config/os`, state, Atlas and the VM's own store writes.
- No lingering: logout stops the service gracefully ("stopped; local work preserved") and the user
  manager ends; login starts it. Reboot: no user manager and no sync process before login; after
  login it runs offline, and connects when the API starts.
- Lingering on (VM only, `loginctl enable-linger`): logout keeps the same PID. Reboot: the user
  manager and Sync run before any login (only the `manager` session exists), API absent; when the
  API starts it connects with the same PID and `NRestarts=0`.

## Findings

- journald ignores `LogRateLimitIntervalSec`/`LogRateLimitBurst` for user units here: a transient
  user unit with burst 100 kept 1000 of 1000 lines (`user-unit-rate-limit` in `linux/vm.log`). An
  earlier, uncommitted module version set them; the module now sets none. The Linux bound is
  the runner's per-transition logging plus journald's own system policy, which the module does not
  change.
- Manual starts count toward `StartLimitBurst`: 5 `up`/activation starts within 300 s leave the unit
  `start-limit-hit` until `systemctl --user reset-failed`. The test reset the counter between
  scenarios, which hid this. Fix pass (Q46): `os sync up` clears the counter; the test no longer does.
- Actionable refusals (bad settings, newer state) exit 1 like a crash, so systemd retries them 5
  times (~25 s) before failing. Fix pass (Q46): refusals exit 78 and the unit sets
  `RestartPreventExitStatus=78`.
- Same-generation activation after `down` restarts the service (sd-switch); after `up` it is untouched.

## Platforms

| | Linux host | Linux VM | macOS host |
| --- | --- | --- | --- |
| OS | NixOS, Linux 6.18.36 x86_64, KVM | NixOS from Nixpkgs `f9a75f41`, kernel 6.18.60, systemd 262 | macOS 14.7.1 (23H222), arm64 |
| Nix | 2.35.6, sandbox on | store shared from the host, overlay on disk | 2.35.6, sandbox off |
| Home Manager | `b787c48e` (26.11) | same, standalone generations | same |
| Package | `bqllcgm0…-os-0.0.0` | same; update fixture `hzczjji3…-os-0.0.1` | `ba67iyl1…-os-0.0.0` |
| Hub | — | Podman 6.1.4 rootless, PostgreSQL 18.4 (pinned digest), API stand-in on 127.0.0.1:8787 | — |
| What ran | eval of both systems, Linux fixtures, scans, VM | lifecycle | eval and build of darwin fixtures, scan |

## Open and returned items

- Returned to owner, decided in the fix pass (Q46, Q47): the macOS log-retention mechanism
  (accepted); a no-restart exit status for refusals (78); the restart/stop numbers (5 s, 5 per
  300 s, 10 s stop deadline; accepted).
- Not run: sleep/wake. `nix/linux-sleep-wake.sh` runs a transient `systemd-run --user` unit with the
  module's properties on a disposable offline root and records PID, restarts, status and the journal
  across a manual suspend; run it on the real machine through `log.sh`.
- Not exercised here: network interfaces going away (fix pass: Linux VM subtest) or Tailscale
  (untested, accepted limit); garbage collection (old generations shown as profile links and GC roots only).
- Fixtures, not product: enrollment, the newer state format, the `0.0.1` package, the API stand-in
  packaging and the unit `Environment` for Podman in the VM.
- `linux/attempt1-red-throttle-test-race.log` (exit 1, `d558560`): the first throttle mutant failed
  on a test race (status read between the outbox write and the runner's status write), not on the
  mutant; fixed in `a78f8b1` and all VM logs rerun. `darwin/attempt1-eval-pipefail.log` (exit 1,
  `6b19037`): a harness bug (pipefail made the expected refusal fail the loop); fixed in `a834a6f`.
- Seen in code here: `os sync status` on Linux crashed if `systemctl` was not on PATH (`spawnSync`
  ENOENT left `stderr` undefined in `serviceState`). Fixed in the fix pass, with a case.

# Sync runtime entry (issue #35, stage: sync-run) — 2026-11-13

Adds `os sync run|status|up|down` to the packaged CLI, around the Sync prototype's own capture and
recovery code, and tests them as plain processes: on Linux from source and from the Nix package, on
the Mac host from the Nix package in `/tmp/os-nix-desktop-*` (no launchctl, no hub). Source commits
`0288a03`, `b4c6fa5`, `f824cf4`, `8077e55`; final evidence ran on `8077e55`. Logs:
[2026-11-desktop/sync-run/](2026-11-desktop/sync-run/) (`linux-run.sh`, `darwin-run.sh`), each
starting with the exact command and ending with `exit <status>`. Supervisor wiring (systemd, launchd,
Home Manager) is not in this stage.

## What was added

- `apps/cli/sync-prototype/`: `lifecycle.mjs`, `hub-commit.mjs`, `hub-commit.sql`, `retirement.mjs`
  from `prototype/sync-safety` at `2d628bb`. Three files are byte-identical. `lifecycle.mjs` gets a
  main guard plus one export line (owner-approved; not export-only), so importing it no longer runs
  its Docker harness. Diff and hashes: `SOURCE.md`, `linux/vendored-source.log`. The guarded file
  still runs the prototype's own harness on Node 26.13 (`linux/vendored-harness.log`). The log
  shows the 19 lifecycle lines but, through `tail -3`, only the last 3 of the 23 hub lines, and its
  `exit 0` is the trailing `rm -rf`'s (before `log.sh` used pipefail).
- `apps/cli/src/sync.ts`, wired in `src/cli.ts` as the `sync` command group. The package copies
  `sync-prototype/` to `lib/os/sync-prototype`; `sync.ts` loads it at runtime, unbundled, because the
  guards and the hub's child process need real file paths (the bundle has no prototype code:
  `linux/checks.log`).
- `apps/api/src/api.ts`: diagnostic `GET /__probe/release` (`PROBE_RELEASE`), so the #32 API can
  stand in for reachability and release checks.
- `apps/cli/test/sync/sync-cases.mjs` (Node built-ins only, runs unchanged on the Mac) and
  `with-sync-hub.sh` (the prototype's scratch hub database in Podman, as `hub-commit.md` documents).

`sync run` order: validate settings, check the secret file is private, take the lock, check the root
binding, then loop every 500 ms: prototype `capture()` (local, never waits for the network), probe the
API with backoff 250 ms to 4 s, and only when the API answers with the same release call prototype
`recover()` against the prototype hub. On SIGINT/SIGTERM it stops admitting work after the current
tick (every prototype call is synchronous, so no local write is in flight), records `stopped`, then
closes the lock; exit 130.

Single writer: `node:sqlite` `PRAGMA locking_mode=EXCLUSIVE; BEGIN IMMEDIATE` on
`<state>/lock.sqlite`; no PID file. The first run on an enrolled root writes `<state>/identity.json`
(realpath, device, inode, state id, `stateFormat: 1`) and `<root>/.os-sync-root.json` (state id and
identity). Later runs accept an alias only when the recorded path still resolves to the recorded
device and inode. Overlap: a root marker in any ancestor or descendant refuses.

Settings: one JSON file passed with `--config`, format `os-sync-settings/provisional-1`, validated by
an Effect Schema in `sync.ts` (unknown keys rejected); it holds paths, the hub URL, a secret-file
reference and the service unit/label. This format is provisional and not a selected schema.
Enrollment in the tests is a test-only fixture calling the prototype's `save()`/`identity()` like its
harness `reset()`; `sync run` never enrolls.

## Results

`sync-cases.mjs`: 18 portable cases plus a secret check; `--hub` adds three cases against the real
prototype hub (Linux only).

| Check | Command (log) | Exit |
| --- | --- | --- |
| Linux, source CLI, all cases with hub | `linux/green-source.log` | 0, 22 PASS |
| Linux, Nix package `bqllcgm0…-os-0.0.0`, all cases with hub | `linux/green-package.log` | 0, 22 PASS |
| macOS, Nix package `ba67iyl1…-os-0.0.0`, portable cases | `darwin/green-package.log` | 0, 19 PASS |
| Red: the package before this stage (`a5e561c`) | `linux/red-before-stage.log` | 1: `Unknown command "sync"` |
| Red: lock replaced by a plain `BEGIN` | `linux/red-mutant-lock.log` | 1: second run admitted (ran until the 20 s bound) |
| Red: overlap check removed | `linux/red-mutant-overlap.log` | 1: inner root admitted |
| Red: release gate removed | `linux/red-mutant-release-gate.log` | 1: mismatched API got the submission (pending 0, expected 1) |
| `checks.x86_64-linux.{os,os-smoke,os-closure}` | `linux/checks.log` | 0 |
| `checks.aarch64-darwin.{os,os-smoke,os-closure}` | `darwin/checks.log` | 0 |
| tsc, `vp lint`, `vp fmt --check` (changed files), CLI runtime and API portable tests | `linux/static.log` | 0 |
| Throwaway secret values absent from evidence, the package and `apps/cli`; derivation has no secret or scratch path | `linux/secret-scan.log` | 0 |
| Scratch hub container gone | `linux/hub-container-gone.log`, end of every hub log | 0 |

What the cases show (Linux = L, macOS = M):
- Two foreground runs on one root and state: the second exits 1 "held by another sync run"; same
  through a symlinked root, a symlinked state, and a symlinked root with a fresh state ("bound to
  other replica state"). M only: a different letter case of root and state is refused the same way
  (case-insensitive APFS); on L a different case is a different, missing path. L, M.
- Competitors leave the incumbent alive and every byte of its root and state (except its own
  `status.json`) unchanged. L, M.
- Same state with a different root, a root inside a bound root, a root containing one, a missing
  root, a missing `identity.json`, a missing state directory and a replaced root (same path, new
  inode) are refused; nothing is recreated or re-enrolled. An unenrolled root is refused. L, M.
- Newer local state (`stateFormat: 2`, written by the test because no newer build exists) is refused
  before any write; all bytes stay. L, M.
- SIGTERM with a pending capture and no hub: exit 130 in 14–115 ms, capture preserved byte for
  byte. L, M. SIGINT: exit 130. L, M.
- SIGKILL at the prototype's own checkpoints (`OS_SYNC_PROBE_FAULT`, which arms its
  `process.kill(SIGKILL)`): after `capture-written` there is no acknowledged record and restart
  captures the current bytes; after `capture-recorded` restart keeps the frozen capture once and the
  newer save stays in the file. These are the prototype's rules. External SIGKILL: status turns
  `stale` after 4 s instead of reporting running; restart gets the lock the kernel released. L, M.
- `status` JSON keeps lifecycle, service, connection, release, pending (outbox count and whether the
  working file differs from the baseline), conflicts and `remoteHead` apart; each runner-reported
  field says `fresh`, `stale`, `recorded` or `unavailable`. `remoteHead` is always unavailable: the
  probe never observes the hub head, so it never claims to be caught up. L, M.
- Hub (L only, real prototype hub; Linux process-level evidence only): API down at start, the run
  stays up and logs each outage once; when the API appears the pending capture is accepted once (hub
  `2|2|0` revisions/receipts/conflicts); API gone again, still running. Mismatched API release
  (`0.0.1`): status gives the reason, the hub stays `1|1|0`, the outbox entry stays unsubmitted and
  the working file stays writable. Offline SIGTERM with a real hub conflict and a newer save held in
  the working file (capture waits on conflict review): exit 130 in 17–27 ms, outbox bytes, the
  working file and the hub conflict (`3|4|1`) all preserved.
- `sync up`/`down`: no user-manager session (L) and no installed service (L: read-only
  `systemctl --user show` of a nonexistent unit on the live manager; M: no plist, launchd never
  queried) give actionable errors, start nothing and leave the foreground run alone. L, M.
- Help for the root, `sync` and `sync run` creates no lock, state or root file; skills are generated
  inside the sandboxed package build (`share/os/skills/stack-probe/commands/sync/*.md`). L, M.
- Invalid settings, a relative path and a group-readable secret file are refused before any state is
  touched. Secret values never appear in CLI output or any scratch file but their own. L, M.

Durability scope: the claims above are what the vendored prototype code does under real stop, kill and
restart, plus the new lock and binding checks. The loop, backoff, status file and up/down are
supervisor wiring.

First green attempt failed on a test race (`linux/attempt1-test-race.log`, exit 1, at `b4c6fa5`): the
conflict case read status and the outbox separately, so it could proceed before the first capture
was settled; fixed in `f824cf4` (one outbox read); 3/3 unlogged local reruns and both green logs then passed.

## Platforms

| | Linux | macOS host |
| --- | --- | --- |
| OS | NixOS, Linux 6.18.36 x86_64 | macOS 14.7.1 (23H222), Darwin 23.6.0 arm64 |
| Nix | 2.35.6 | 2.35.6 |
| Node / pnpm | 26.13.0 (`nodejs-slim_26` in the package, `nodejs_26` in the dev shell) / 12.9.0 | 26.13.0 |
| Nixpkgs | `f9a75f41` (unchanged) | same |
| Package | `bqllcgm07yk1g7vj29k50sy38f2dzqmd-os-0.0.0` | `ba67iyl1a0nl80y0hgv3gk1hii7q4d43-os-0.0.0` |
| Filesystem | case-sensitive | APFS, case-insensitive |
| Hub | Podman 6.1.4 (host NixOS package), `postgres@sha256:4aabea78…` = PostgreSQL 18.4, `--network none`, tmpfs | none (supervisor decision during this stage) |

## Open and returned items

- Returned to owner: none from this stage at the time; the review found the first-bind race below,
  which the owner decided (Q44) and the fix pass closed.
- Not shown here: real `systemctl --user start/stop` and `launchctl bootstrap/bootout`, idempotence
  and waiting for termination (NixOS VM and Tart stages); macOS hub, conflict and release cases
  (no hub on the Mac, a supervisor decision during this stage; accepted as Linux-only, Q48d).
- Real enrollment is still an open ADR-0004 production condition; the tests enroll with a
  test-only fixture.
- Two runs that first-bind the same unbound root to two different state directories at the same
  instant could both pass the marker check; the lock was per state. The same held for `A` and
  `A/sub`. Closed in the fix pass by the bind lock under HOME (red before, 600/600 after).
- The overlap check walks the whole root at every start (`shortcut:` comment in `sync.ts`).
- The prototype handles one fixed file (`note.md`); `sync run` inherits that.
- The settings format, tick, backoff and stale threshold are provisional.
- This stage changed the package (new `lib/os/sync-prototype`, bigger bundle); `checks.<system>`
  were rerun on both platforms, but the package stage's repeated-build comparison was not.
- `vp check` reports a README.md formatting issue that predates this stage (`linux/static.log`).

# Desktop packaging (issue #35, stage: package) — 2026-11-13

Adds `packages.<system>.os`, `apps.<system>.os`, `devShells.<system>.default` and
`checks.<system>` (`os`, `os-smoke`, `os-closure`) for `x86_64-linux` and `aarch64-darwin`
to `flake.nix`. Home Manager outputs and lifecycle checks belong to later stages. Source commits
`296f704` (outputs) and `8ba783a` (source filter fix; same derivations, see below). Logs:
[2026-11-desktop/package/](2026-11-desktop/package/), `linux/` from this NixOS host, `darwin/`
from the Mac host (copied back). Each log starts with the exact command and ends with
`exit <status>`. The Mac commands are in `darwin-run.sh`.

## Pins

| Item | Value |
| --- | --- |
| Source | `296f7046a388f6d8f855fbd04d13992215a542bd`, then `8ba783a73f8ce000729cfad2dad76457c96fcc36` |
| Nixpkgs | `f9a75f41be3a74eab55d3a7679d34ad6cc0da977` (`narHash sha256-Wojg9lIH…Zg=`), unchanged from #32 |
| Node runtime | `nodejs-slim_26` 26.13.0 (the same Node build `nodejs_26` wraps) |
| pnpm | `pnpm_12` 12.9.0, a native (Rust) binary. Corrected in the fix pass: this row said Nixpkgs runs pnpm on nodejs-slim 24.21.0; that is the `pnpm.nodejs-slim` passthru, which the dependency fetch puts on PATH, while the package build and the CLI use Node 26.13.0 |
| Lockfile / catalog | `pnpm-lock.yaml` `a2d66704…a202` (as #32), `pnpm-workspace.yaml` `c970f8e7…124f` |
| Dependency FOD | `fetchPnpmDeps`, `fetcherVersion = 5`, `pnpmWorkspaces = ["@probe/cli..."]`, `sha256-RZIQrMxJMzcvd21P1K+mzUZCwVUl8ZAZv3Fl+RhHHFE=` |
| CLI build | `crust build` (`@crustjs/crust` 0.5.6) in `apps/cli`, called directly, never `vp run` |
| Nix | 2.35.6 on both hosts |

`pins.log` (both platforms); helper source lines: `linux/helper-source.log`.

## Locked pnpm helper (read at the locked revision)

`pkgs/build-support/node/fetch-pnpm-deps/` at `f9a75f41`: supported `fetcherVersion`s are 3, 4
and 5, and 3 is refused for pnpm ≥ 11; 5 (the documented value for new packages) keeps the
virtual store out of the archive. The fetcher runs `pnpm install --force --ignore-scripts
--frozen-lockfile` with `force_ignores_platform` (all platforms' optional packages) and the
`--filter` flags from `pnpmWorkspaces`, then archives a reproducible tarball with an SQL dump of
the store index. `pnpmConfigHook` unpacks it, sets `npm_config_platform/arch` to the host, sets
`pm_on_fail=ignore` and `trust_lockfile=true` (supply-chain checks already ran in the fetcher),
and runs `pnpm install --offline --ignore-scripts --frozen-lockfile` with the same filters.

## Results

| Check | Linux | darwin |
| --- | --- | --- |
| Dependency FOD | built, then `--rebuild` re-fetched and matched the hash (`deps-fetch-rebuild.log`, exit 0) | first fetch on the Mac produced the same output path and hash (`deps-fetch.log`, exit 0) |
| Unpatched Crust Bun (red) | `red-unpatched-bun.log`, exit 1: `spawn …/crust-bun-linux-x64 ENOENT` | not applicable |
| Clean build 1 | output deleted first, then built (`build-clean-1.log`, exit 0) | first build on the host (`build.log`, exit 0) |
| Clean build 2 | `--rebuild` matched build 1: NAR `sha256-ZeI1irFg…hFA=` (`build-clean-2-rebuild.log`, exit 0) | `--rebuild` matched build 1: NAR `sha256-s9DGChyr…2yA=` (`build-clean-2-rebuild.log`, exit 0) |
| `checks.<system>` | `checks.log`, `flake-check.log`, exit 0 | `checks.log`, `flake-check.log`, exit 0 |
| Smoke outside checkout, `env -i` | `smoke-outside.log`, exit 0, also inside `unshare -rn` (no network) | `smoke-outside.log`, exit 0, macOS `/bin/bash` 3.2 |
| Stale skill (red) | `red-smoke-stale-skill.log`, exit 1: `SMOKE_FAILED: version mismatch` | not run |
| `nix run …#os -- --help` from an empty dir | `app.log`, exit 0 | `app.log`, exit 0 |
| Runtime closure | `closure.log`, exit 0: 214.5 MiB | `closure.log`, exit 0: 193.2 MiB |
| Installed tree (install scripts, native packages, Bun) | `build-tree.log`, exit 0 | `build-tree.log`, exit 0 |
| Dev shell | `devshell.log`, exit 0: drvPath equals #32's (`c3a1d57`) | `devshell.log`, exit 0: builds |
| node_modules in a `path:` source (red/green) | `red-fileset-node-modules.log` exit 1, `green-fileset-node-modules.log` exit 0 | covered by the same fileset |
| `8ba783a` derivations equal `296f704`'s | `same-drv-8ba783a.log`, exit 0 | `same-drv-8ba783a.log`, exit 0 |
| Host paths in package files | `leak-scan.log`, exit 0: none | files equal Linux except `bin/os` (`hashes.log`) |

What the smoke script (`tooling/package-smoke.sh`, also `checks.<system>.os-smoke` inside the
sandbox) shows on both platforms: `os --help` exits 0 with empty stderr and lists `get`, `set`,
`wait`; the skill source it reports is `$out/lib/os/skills/stack-probe`, a link to
`$out/share/os/skills/stack-probe`; `SKILL.md` metadata version equals the packaged
`package.json` version (0.0.0) and every command has its skill file; `os wait` exits 130 on
SIGTERM and releases its resource; `os get` against a closed loopback port fails with a
transport error; HOME and the working directory stay empty (no skill links, no caches).

Native assets and install scripts (`build-tree.log`):
- None of the installed packages (138 on Linux, 139 on darwin) has a `preinstall`, `install` or
  `postinstall` script, so `--ignore-scripts` skips nothing.
- Crust's embedded Bun on Linux is a generic ELF (`/lib64/ld-linux-x86-64.so.2`, needs only
  glibc: libc, libpthread, libdl, libm). `autoPatchelf` on the platform package before
  `crust build` sets the Nix loader; the Bun payload survives patching.
- On darwin it is a Mach-O arm64 executable linking only `/usr/lib` system libraries
  (libicucore, libresolv, libc++, libSystem), ad hoc linker-signed. It runs unmodified; no patch,
  re-signing or extra input.
- The Vite+, Rolldown, Oxc, Yuku and lightningcss bindings are installed for the host (they are
  devDependencies of `@probe/cli`) but `crust build` does not execute them, and none reach the
  output.

Runtime closure (`closure.log`): `$out` holds `bin/os` (makeWrapper: Nix bash execs Nix Node on
the bundle), `lib/os/{bin/stack-probe.js,package.json}`, `lib/os/skills` (link) and
`share/os/skills`. Its direct references are bash and nodejs-slim-26.13.0 only; no pnpm, Crust,
Bun, Vite+, node_modules or source paths. The rest is nodejs-slim's own closure, which includes
build-only outputs nixpkgs' Node keeps references to (`openssl-dev`, `zlib-dev`/`-static`,
`libuv-dev`, `lief`, `gtest`; about 16 MiB on Linux, `nix why-depends` in the log). That is
upstream Node packaging, not this derivation.

Repeated builds: on each host the second build reproduced the first NAR hash. Across platforms
the bundle, `package.json` and all nine skill files are byte-identical; only the wrapper differs
(store paths). This is two builds per host with the same inputs, not a general
bit-for-bit reproducibility claim.

Isolation: Linux builds run in the Nix sandbox (`sandbox = true`, no network); the source is a
fileset of manifests, lockfile, `apps/cli/src` and `packages/` (no `node_modules`, `.crust` or
task cache), HOME is a temporary directory, and only declared inputs are on PATH. The Mac host
has `sandbox = false` and the user is not trusted, so `--option sandbox true` is ignored
(`darwin/sandbox-option.log`). The darwin build follows the same recipe (`--offline` install,
direct `crust build`) but network isolation is not enforced there. The fix pass tried it in a
Tart VM with `sandbox = true`: the build fails in pnpm's `.bin/crust` shim (fix pass, Q48b).

The first `nix store delete` on this host (in `build-clean-1.log`) also pruned dangling
`/nix/var/nix/gcroots/auto` links whose targets no longer existed, one of them named
`~/.local/state/home-manager/gcroots/new-home`. No Home Manager generation, profile or file
changed; later steps used `--rebuild` instead.

## Returned to the owner

- darwin network isolation of the package build: enable the Nix sandbox on the Mac (or make
  the user trusted), or accept a sandboxed rebuild inside the throwaway Tart VM, then rerun
  `darwin-run.sh`. Without that, the darwin build is shown to work offline by design
  (`--offline` install from the FOD) but not proven network-isolated. Fix pass result: with the
  sandbox on, the build fails in pnpm 12.9.0's shim (fixed upstream in pnpm 12.19.0); still
  returned.

## Notes

- The package exposes the #32 CLI as `bin/os`; its Crust name and skill are still
  `stack-probe`. Renaming the CLI is a source change outside packaging.
- The CLI has no `--version`; the version shared by `package.json` and `SKILL.md` comes from
  `apps/cli/package.json`, while `src/cli.ts` repeats `0.0.0` as a literal.
- The dependency FOD fetches every platform's optional packages (958 MiB), so one hash serves
  both systems.

# Final cleanup pass (fix2) — 2026-11-08

Closes the fix-pass review's leftovers (its findings 1, 2, 4, 5, 6 and 10 and its overclaims) and
applies owner decisions Q37 (Vite+'s package-manager model) and Q36 (`--tsgo-experimental-api`
trial). Nothing blocks; one observation goes to the owner (Kit forwarder, end of the retry section). Logs: [2026-11-08/fix2/](2026-11-08/fix2/); each
starts with the exact command and ends with `exit <status>`. Everything ran inside
`nix develop 'path:.'`: Nix Node 26.13.0 and Nix pnpm 12.9.0 for direct commands, Vite+'s
provisioned pnpm 12.9.0 for `vp run` tasks (Q37).

## Final runs (fresh clone)

Source commit `a30b2fb`, cloned with `git clone --branch probe/node-vite-nub <worktree>
/tmp/os-32-final-clone` and run there twice; logs copied to
[2026-11-08/fix2/final/](2026-11-08/fix2/final/).

| Command (in the clone's probe dir) | Exit | Log / result |
| `nix develop 'path:.' -c ./verify.sh evidence/2026-11-08/fix2/final/run1` | 0 | `final/run1.log`: 20 steps, `ALL_GATES_PASSED`, about 250 s |
| same, `run2` | 0 | `final/run2.log`: 20 steps, `ALL_GATES_PASSED`, about 250 s |

Both runs, every step exit 0:
- `repo-clean`: `repo-status-before.txt` is empty ("git status empty"), no opt-out.
- `tasks-ci`: 0/9 cache hits, 9/9 successful. Tests: api-runtime 5, cli-runtime 1, web-browser
  3 (query policy JSON: `retriedOnce` 502/503/504 and two `net::ERR_CONNECTION_RESET`, 3 reset
  connections, `hydrationReads` 0, `retried400` 0, `net::ERR_ABORTED` on navigation),
  api-runner 10, cli-runner 6, cli-artifact 6, api-artifact 4.
- `web-diagnostics`: both gap tripwires hold. `web-diagnostics-trial`: 13 cases, missed 0.
- `task-cache`: `TASK_CACHE_CHECKS_PASSED`.
- `sources-restored` and `repo-status-unchanged`. The two source manifests are identical (72
  files, lockfile `a2d66704…a202`).

Per gate: 1–6 pass; gate 4 with the two accepted `--tsgo` gaps (tripwired) and the
non-gating Q36 trial; gate 5 with the Kit environment fingerprint accepted for the local cache.

## Q37: pnpm pinned with its integrity; `vp run` provisions the same pnpm

`package.json` `packageManager` is now
`pnpm@12.9.0+sha512.8f64efa0…830ddd`: corepack's `<name>@<version>+<algorithm>.<hex>` form, the
hex being the registry `dist.integrity` of pnpm 12.9.0 (`sha512-j2Tv…MN3Q==`) re-encoded. No other
manifest, lockfile or setting changed.

| Command | Exit | Log / result |
| `evidence/2026-11-08/fix2/pm-integrity.sh` | 0 | `pm-integrity.log`, `PM_INTEGRITY_CHECKS_PASSED` (details below) |

What `pm-integrity.log` shows:
- The registry integrity equals the lockfile's `pnpm@12.9.0` resolution, and its hex equals the
  `sha512sum` of the downloaded tarball; `package.json` carries exactly that pin.
- The Nix pnpm (`/nix/store/…-pnpm-12.9.0`) accepts it with `pmOnFail: error`: frozen and plain
  installs exit 0 and leave `pnpm-lock.yaml` byte-identical (`a2d66704…a202`).
- A mismatched version (`pnpm@12.8.0+sha512.<its own hash>`) fails: `ERR_PNPM_BAD_PM_VERSION`,
  exit 1.
- `vp run` with the host data dir: the task's first pnpm is
  `~/.local/share/vite-plus/package_manager/pnpm/12.9.0/pnpm/bin/pnpm`, version 12.9.0. With an
  empty `VP_HOME` (network on), `vp run` provisions `12.9.0` there and the task runs that binary.
- Observation: with a wrong hash for 12.9.0, the Nix pnpm still installs (it checks only the
  version), while `vp run` refuses with "Hash mismatch for pnpm@12.9.0" and provisions nothing.

Accepted as Vite+'s intended model (Q37): Nix supplies Node and the pnpm for direct commands; `vp
run` tasks use Vite+'s provisioned pnpm of the same pinned version. Fix-pass item 4 is resolved
by this decision. For #35: provisioning needs the network once per data dir, so offline Nix
derivation builds must call `vp build` / `vp pack` directly, not through `vp run`.

## verify.sh requires a committed tree (review finding 1/2)

New step 02 `repo-clean`, before the clean step: `git status --porcelain --untracked-files=all`
outside evidence/ must be empty, unless `VERIFY_ALLOW_DIRTY=1` (development runs). The final
`repo-status-unchanged` check (after == before) stays. The header and README now say that
verify.sh needs registry network access (`pnpm deploy` supply-chain metadata, and `vp run`
provisioning pnpm when the data dir lacks it).

| Command | Exit | Log / result |
| `./verify.sh …/verify-dirty-red` on the uncommitted tree | 1 | `verify-dirty-red.log`: stops at `02 repo-clean`, listing the 3 modified files |
| `VERIFY_ALLOW_DIRTY=1 ./verify.sh …/verify-dirty-allowed` on the uncommitted tree | 0 | `verify-dirty-allowed.log`: 20 steps, `ALL_GATES_PASSED` (development run) |

## Red and green runs reproduce at the final commit (review finding 4)

`fix/item1/red.sh` now runs the current task, `vp run web:test --grep 'query policy'` (which
rebuilds apps/web and the API release build first), instead of the removed apps/web `build`
script, and takes the old policy from `becc42d`, not `HEAD`. A `green` mode runs the same
command without an edit. `fix/item5/red.sh` takes the control tsconfig from `becc42d`. Both
scripts, and `fix/q31/red.sh`, take an optional log directory; the fix-pass logs stay as they were.

| Command | Exit | Log / result |
| `fix/item1/red.sh green evidence/2026-11-08/fix2/item1` | 0 | `item1/green.log`: 1 passed |
| `fix/item1/red.sh head-policy …` | 1 | `item1/red-head-policy.log`: no poll read (expected 1, got 0) |
| `… ssr-retry` | 1 | `red-ssr-retry.log`: SSR status 200, not 500 |
| `… no-signal` | 1 | `red-no-signal.log`: the navigation read is not aborted |
| `… no-retry` | 1 | `red-no-retry.log`: value stays 0 after the 503 |
| `… retry-any` | 1 | `red-retry-any.log`: the 400 is retried (`[400, 200]`) |
| `fix/item5/red.sh tooling-type-error evidence/2026-11-08/fix2/item5` | 1 | `item5/red-tooling-type-error.log`: TS2322 |
| `fix/item5/red.sh tooling-type-error-head-tsconfig …` (control, `becc42d` tsconfig) | 0 | `item5/red-tooling-type-error-head-tsconfig.log`: not caught before |

## Query retry coverage (review finding 5)

`apps/web/browser.spec.ts`, test `query policy: …`:
- 502, 503, 504 and a transport failure each fail twice in a row. The browser makes exactly two
  reads, the second at least 250 ms after the first, and no third read within the next second
  (`times: 1`). Before that, a single 503 still recovers to 200.
- The transport failure: the page now loads through a second loopback fault proxy in front of
  Kit, which resets every read connection (`socket.resetAndDestroy()`) while switched on. The
  browser's reads fail with `net::ERR_CONNECTION_RESET`. Chromium may resend a reset request once
  on its own (pooled connection: 3 resets for 2 page reads in the green run), so the switch is not
  a counted fault.
- 0 browser reads after hydration is now asserted after a 1 s wait, so a mount refetch cannot
  race the check.
- The hidden/offline poll pause is not tested; the claim is removed from this file (it is
  Query's default, `refetchIntervalInBackground: false`).

| Command | Exit | Log / result |
| `fix/item1/red.sh green …` | 0 | `item1/green.log`: `retriedOnce: {502: 1, 503: 1, 504: 1, transport: [net::ERR_CONNECTION_RESET ×2], resetConnections: 3}` |
| `… stale-zero` (`staleTime: 0`) | 1 | `red-stale-zero.log`: 1 browser read after hydration, expected 0 |
| `… retry-twice` (`times: 2`) | 1 | `red-retry-twice.log`: a third read for the 502 case |
| `… only-503` (502/504 not transient) | 1 | `red-only-503.log`: no retry for the 502 case |
| `… no-transport` (`TransportError` not transient) | 1 | `red-no-transport.log`: no retry for the reset case |

Observation (`kit-upstream-reset.log`, exit 0): when the API connection itself resets, the Kit
`/api` forwarder answers 500, which the policy does not retry (only 502/503/504 and browser
transport failures are retried). Mapping that case to 502 in the forwarder would be a product
change; left as is and reported.

## Q36: `--tsgo-experimental-api` trial, not a gate

`svelte-check --tsgo --incremental` (`web:check`) stays the gate. `check-diagnostics.sh <dir>
--tsgo-experimental-api` runs the same cases with `svelte-check --tsgo-experimental-api
--tsconfig ./tsconfig.json --fail-on-warnings` instead (it cannot be combined with
`--incremental` or `--tsgo`). Each case is recorded as caught or missed in `trial.txt`, and the
script exits 0. verify.sh step `web-diagnostics-trial` runs it and passes whatever it finds.
svelte-check labels the flag "Experimental feature, might break without warning". Selecting it
is the owner's later decision.

| Case | Expected | Gate (`--tsgo --incremental`) | Trial (`--tsgo-experimental-api`) |
| TS error (`src/type-error.ts`) | fail with TS2322 | caught | caught (exit 1, TS2322) |
| Svelte type error | fail with TS2322 in the component | caught | caught (exit 1) |
| a11y warning | fail with `a11y_missing_attribute` | caught | caught (exit 1, warning) |
| compiler error | fail in the component | caught | caught (exit 1) |
| renamed component | new name only | caught | caught (exit 1) |
| deleted component | no stale diagnostic | pass | pass (exit 0) |
| relative component prop error | fail with TS2322 | caught | caught (exit 1) |
| missing `.svelte` import (renamed, importer not updated) | "Cannot find module" | **missed** (accepted gap, Q31) | caught (exit 1, "Cannot find module '../../lib/Badge.svelte'") |
| `#lib` component prop error (language-tools#3142) | fail with TS2322 | **missed** (accepted gap, Q31) | caught (exit 1, TS2322 at `<Badge count="one" />`) |

| Command | Exit | Log / result |
| `apps/web/check-diagnostics.sh …/q36/gate` | 0 | `q36/gate.log`: the gate sequence, both gap tripwires hold |
| `apps/web/check-diagnostics.sh …/q36/trial --tsgo-experimental-api` | 0 | `q36/trial.log`, `trial/trial.txt`: 13 cases, missed 0 |
| `q36/trial-red.sh` (trial checker replaced by `true`) | 0 | `q36/trial-red.log`: 18 MISSED lines (8 failing cases, 10 diagnostic checks), still exit 0: `TRIAL_REPORTS_MISSES` |
| `fix/q31/red.sh gate-catches|comparison-silent evidence/2026-11-08/fix2/q36` | 1 / 1 | `q36/red-*.log`: the Q31 tripwires still fire after the refactor |

## Stale text fixed (review finding 10, overclaims)

- "Everything ran with Nix pnpm" now names the `vp run` pnpm (fix-pass, gate 5 and gate 2/6
  sections).
- "Clean repository state" in the fix-pass section now says build state; the git state is
  enforced by `repo-clean`.
- README Sources links the v1.5.0 migrate-rules doc.
- The fix-pass section says its numbers are the fix brief's items 1–6, not the review's.


# Fix pass (review findings) and final end-to-end run — 2026-11-08

Fixes the spec review's blocking findings B1 (ADR-0014 query policy) and B2 (API release
artifact) and its non-blocking findings, and applies the owner decisions Q31 and Q32. The
numbered sections below are the fix brief's items 1–6, not the review's finding numbers. Every
item passed except **item 4 (Vite+-downloaded pnpm on task PATH), then returned to the owner and
since resolved by owner decision Q37** (top section).
`verify.sh` ran from clean build state (node_modules, build output, task cache) twice in a row and
exited 0 both times (`fix/final/run1.log`, `run2.log`, 18 steps each); the git tree was not
clean then (`repo-status-before.txt` lists the uncommitted fix), which the top section's runs
fix. Logs: [2026-11-08/fix/](2026-11-08/fix/). Each log starts with the exact command and ends
with `exit <status>`. Everything ran inside `nix develop 'path:.'` with Nix Node 26.13.0; Nix supplied Node and the pnpm for direct commands; `vp run` tasks saw Vite+'s provisioned pnpm 12.9.0 first on PATH (accepted, Q37).

One supervisor decision during the pass (item 3, option B): the apps/web tasks stay root tasks
(below).

## 1. ADR-0014 query policy in apps/web (review B1)

`apps/web/src/lib/counter.ts`: `staleTime: 5_000` (counted from `dataUpdatedAt`, which hydration
carries from the server fetch), `refetchInterval: 5_000`, the query `signal` passed to `Effect.runPromise` (Query aborts unobserved reads), and
in the browser exactly one retry after 250 ms for `TransportError` or 502/503/504 inside one 5 s
`Effect.timeout` across both attempts. Query's own `retry` is off, so both attempts share the
deadline; SSR (`+page.server.ts`, `ssr: true`) never retries. New Playwright test
`query policy: ...` puts a loopback fault proxy between the Kit server and the API.

| Command | Exit | Log / result |
| `cd apps/web && pnpm run build && pnpm exec playwright test` | 0 | `item1/green.log`: 3 passed; SSR 503 → 500 after 1 read; 0 browser reads after hydration; 1 poll read > 5 s after the server fetch; 503 → retry ≥ 250 ms later → 200; 400 not retried; slow poll read `net::ERR_ABORTED` on client navigation |
| `item1/red.sh head-policy` (HEAD policy: 30 s, no poll) | 1 | `red-head-policy.log`: no poll read (expected 1, got 0) |
| `item1/red.sh ssr-retry` | 1 | `red-ssr-retry.log`: SSR status 200 instead of 500 |
| `item1/red.sh no-signal` | 1 | `red-no-signal.log`: the read is not aborted |
| `item1/red.sh no-retry` | 1 | `red-no-retry.log`: value stays 0 after the 503 |
| `item1/red.sh retry-any` | 1 | `red-retry-any.log`: the 400 is retried (no error shown) |

These runs used the apps/web `build` script of an intermediate tree and `git show HEAD:` at
`becc42d`; the top section re-runs them at the final commit with the current task.

## 2. API release artifact (review B2)

`apps/api` builds with `vp pack` (Vite+'s bundled tsdown 0.23) to `dist/main.mjs`,
`dist/migrate.mjs` and `dist/migrations/` (the Module history). `@probe/api-client` and
`@probe/auxiliary` moved to devDependencies, so tsdown inlines them; `deps.onlyImport` lists the
four npm dependencies, so any other import, including a workspace package left external, fails
the build. `files: ["dist"]`; `start` is `node dist/main.mjs`. Release copy: pnpm 12's documented
`pnpm --filter @probe/api --prod deploy <dir>`; since pnpm 12.2 it no longer requires
`injectWorkspacePackages` (pnpm.io/cli/deploy), so no setting, peer rule or override changed.
Tasks: `@probe/api#build` (cached, `dist/**`) and `@probe/api#test:artifact` (uncached, after
`build`, inside `with-postgres.sh`). `web:test` now depends on `@probe/api#build` and Playwright
runs the API from `dist`. The runner test's source run is relabelled "source form".

| Command | Exit | Log / result |
| fresh `pnpm install --ignore-scripts` (lock and node_modules deleted) | 0 | `item2/install-fresh.log` |
| frozen install from clean node_modules, lockfile byte-identical | 0 | `item2/install-frozen.log` |
| `pnpm peers check && pnpm -r peers check` | 0 | `item2/peers-check.log` |
| `node inspect-resolution.mjs` | 0 | `item2/physical-runtime-resolution.log`: one Effect copy |
| `git diff HEAD -- pnpm-lock.yaml` | 0 | `item2/lockfile-diff.log`: only the two apps/api importer entries move to devDependencies; no resolution change |
| artifact tests with `dist` removed | 1 | `item2/artifact-red-unbuilt.log`: 4 failed |
| `item2/pack-red.sh` (workspace packages left external) | 1 | `pack-red.log`: `@probe/api-client/contract is imported in main.mjs but is not included in deps.onlyImport` |
| `vp run @probe/api#test:artifact` | 0 | `item2/artifact.log`: 4 passed: imports are node builtins and the 4 dependencies, contract inlined; plain Node runs `dist` in place (no loader, `NODE_OPTIONS` removed); the Nix pnpm deploys to a temp dir with no node_modules or workspace above it, containing `dist`, `package.json` and exactly the 4 dependencies; from there `migrate.mjs` migrates the disposable cluster twice and `main.mjs` serves typed calls and exits 130 on SIGTERM |

The artifact test picks the `/nix/store` pnpm explicitly, because `vp run` puts a downloaded
pnpm first on task PATH (item 4).

## 3. Packages own their tasks (review non-blocking 2)

apps/api and apps/cli define their cached or ordered tasks in their own `vite.config.ts`
(`run.tasks`, workspace-based `flake.lock`/`pnpm-lock.yaml` inputs); their uncached commands stay
package scripts (`dev`, `migrate`, `test:runtime`, `test:runner`), which Vite Task does not cache
by default; `@probe/db` keeps its `generate` script (`vp run @probe/db#generate`). No command is
defined twice. The root keeps `typecheck`, `static`, `test`, the aggregates `build`/`ci` and
`side-effect`.

**Exception (supervisor decision, option B): the apps/web tasks stay root tasks.** With them in
`apps/web/vite.config.ts`, the `vp run` runner evaluates that config to find tasks, and its
`vite-plus` import (`export * from "vite"`) loads apps/web's TS6-context core next to the root
TS7-context one: the runner process loads 2 cores, every task process 1
(`item3/web-tasks-in-package/31-web-identity-records.log`, failing at the identity assertion).
`lazyPlugins` cannot avoid it. The web tasks (`web:sync`, `web:check`, `web:build`, `web:test`)
are each defined once, at the root, and move to apps/web when the TS6 companion goes. The
first move attempt also showed that a bare `vp build` resolves to the root bin inside `vp run`
(2 cores in the build process), so `vpx vp build` stays.

`tooling/task-cache.mjs` now asserts this layout (root task list, package tasks, scripts, no
apps/web scripts or tasks, ordering edges incl. `web:test` → `@probe/api#build`), covers the
API build (outputs, restore, transitive edits) and the new input classes (item 5).

| Command | Exit | Log / result |
| `node tooling/task-cache.mjs evidence/2026-11-08/fix/item3/task-cache` | 0 | `item3/task-cache.log`, `task-cache/01..33`: summary in `33-summary.log` |
| same, apps/web tasks in apps/web/vite.config.ts | 1 | `item3/web-tasks-in-package.log`: runner loads 2 cores |
| `item3/red.sh cli-inputs` | 1 | `red-cli-inputs.log` |
| `item3/red.sh env-undeclared` | 1 | `red-env-undeclared.log` |
| `item3/red.sh root-vp` | 1 | `red-root-vp.log` |
| `item3/red.sh restore-listing` | 1 | `red-restore-listing.log` |

## 4. Downloaded pnpm on task PATH — returned to the owner, resolved by Q37 (top section)

Source and docs (Vite+ 1.5.0): the data directory is `~/.local/share/vite-plus`
(`XDG_DATA_HOME`), or `VP_HOME`, which "also applies at runtime" (`docs/guide/global-cli.md`);
the native binding's strings include `failed to prepend managed package manager bin to direct
command PATH`. `vp run` itself resolves the declared package manager (`packageManager:
pnpm@12.9.0`), downloads it into `<data>/package_manager/pnpm/<version>` when it is missing, and
prepends its bin to every task PATH. `docs/guide/package-management.md`: "Vite+ currently
downloads the declared package manager (the `onFail: "download"` behavior); the other `onFail`
values are accepted but not yet differentiated." `VP_PNPM_MANAGER`/`VP_PM_MANAGER` are
documented as saved installer choices of the global CLI; the local CLI cannot run `vp env off`.

`item4/pm-download.log` (`fix/pm-download.sh`, exit 0): with the host data dir, the task's first
pnpm is the downloaded 12.9.0; with an empty `VP_HOME` and network on, `vp run` downloads pnpm
12.9.0 into it and puts it first; `VP_PNPM_MANAGER=no`, `VP_PM_MANAGER=no` and
`devEngines.packageManager.onFail: "error"` change nothing. The Nix pnpm follows on PATH. Earlier
(`gate5/task-path.log`) an offline run fell back to the Nix pnpm without writing anything.

So an isolated data dir only moves the download, and no documented setting prevents it.
Passing would need a workaround (offline network namespace for `vp run`, a registry
redirect, or deleting the download), so the item stops here. `verify.sh` is unchanged in this
respect and documents the host state; the host directory was not deleted. No task runs a
bare `pnpm`; the API artifact test selects the Nix pnpm by path.

## 5. Coverage gaps

| Check | Exit | Log / result |
| vpx fixture `apps/api/test/runner/resolve/` (tsconfig `paths`, `.js` → `.ts`, extensionless); plain Node control fails with `ERR_MODULE_NOT_FOUND` | 0 | runner test `vpx resolves ...` (final `api-runner`) |
| `item5/red.sh vpx-no-paths` | 1 | `red-vpx-no-paths.log`: `Cannot find package '@fixture/paths'` |
| root `vite.config.ts` edit as input | 0 | `item3/task-cache/*-root-config-edit.log`: typecheck, static, test miss on `vite.config.ts`; package tasks hit (they load their own config) |
| `apps/api/package.json` edit as input | 0 | `*-package-manifest-edit.log`: `@probe/api#build` (and typecheck, static, `@probe/api#test`) miss on it |
| `tooling/*.ts` in the TS7 typecheck (root `tsconfig.json` includes `tooling`, `allowJs`) | 0 | final `tasks-ci` |
| `item5/red.sh tooling-type-error` | 1 | `red-tooling-type-error.log`: TS2322 in `tooling/format-lint.test.ts` |
| same error with the HEAD tsconfig (control) | 0 | `red-tooling-type-error-head-tsconfig.log`: not caught before |
| skill content: `set.md` documents `value`; `crust build` in place under a counting API and a resource marker: no request, no resource, byte-identical `.crust` | 0 | `item5/cli-artifact.log` (6 passed) |
| `item5/red.sh skill-arg` / `build-acquires` | 1 / 1 | `red-skill-arg.log` (`value` missing from set.md), `red-build-acquires.log` (generation acquires the resource) |
| API in-flight drain: SIGTERM while `/__probe/slow` is in flight → 200 `finished`, then exit 130 and `API_STOPPED` | 0 | runtime test in `serve.test.ts` (final `api-runtime`, 5 tests) |
| `item5/drain-red.sh` (graceful shutdown timeout 1 ms) | 1 | `drain-red.log`: the in-flight request gets 503 |
| gate 1 negatives on the current lockfile (`item5/gate1-negatives.sh`, scratch copy) | 0 | `item5/gate1-negatives/`: without the exception, the frozen install still succeeds (it does not re-check peers) but `pnpm peers check` and a fresh install fail with exactly the 5 consumers; with it, a `vite@^7` consumer fails install and `pnpm -r peers check` |

## 6. Cleanups

- `probe-browser-modules.json` lists module ids relative to the probe root; the build fails if
  an absolute or `..` path remains.
- README "Approved peer exception": core 1.5.0.
- `verify.sh`: the source manifest adds root `tsconfig.json`, `flake.nix`, `with-postgres.sh`,
  `inspect-resolution.mjs` and `verify.sh`; a final `repo-status-unchanged` step compares
  `git status --porcelain --untracked-files=all` (evidence/ excluded) before and after the
  checks. Host state (pnpm store, `~/.local/share/vite-plus`, inherited environment) is not
  reset. The step compares rather than requiring an empty status; the top section adds the
  empty-status requirement (`repo-clean`).
- README gate table: the architecture check runs on its fixture tree only.
- Effect `runMain` exits 130 when SIGTERM interrupts the API host (tests expect 130). A systemd
  unit needs `SuccessExitStatus=130` or a custom teardown (#35).

## Owner decisions applied

- **Q31.** The two `--tsgo` false negatives are accepted known upstream limits.
  `check-diagnostics.sh` `gap()` is now a tripwire: it fails unless the gate check exits 0 and
  the TS6 comparison exits non-zero. `q31/diagnostics.log` 0; `q31/red-gate-catches.log` 1
  (step 12 keeps the relative import, so `--tsgo` reports the prop error: "known --tsgo gap
  changed"); `q31/red-comparison-silent.log` 1 (comparison no longer reports step 10).
- **Q32.** The Kit whole-environment fingerprint is accepted for the local cache only, never
  shared; tasks are not wrapped in `env -i`. Corrected the gate 5 sentence below: Kit does not
  receive or inline undeclared variables. The spec review's experiment 2 imported an
  undeclared, non-passthrough variable from `$env/static/private` and the build failed with
  `MISSING_EXPORT`; the value reached neither the output nor the cache. Passthrough `*_TOKEN`
  variables were not tested.

## Final run

`nix develop 'path:.' -c ./verify.sh evidence/2026-11-08/fix/final/runN` (`fix/final/run1.log`
244 s, `run2.log` 267 s; both runs start from the same source manifest). One earlier attempt
stopped right after step 02 with exit 127 because the PATH filter for a host `bun` also dropped the host
`git` that the new status check needs; `verify.sh` now resolves `git` before filtering (log
not kept).

| Step | Gate | run1 | run2 |
| toolchain (Nix node v26.13.0, pnpm 12.9.0, no `bun`) | 1 | 0 | 0 |
| clean (node_modules, Kit output, builds, `apps/api/dist`, task cache) | – | 0 | 0 |
| install-frozen (lockfile hash unchanged) | 1 | 0 | 0 |
| peers-check | 1 | 0 | 0 |
| identity (`inspect-resolution.mjs`) | 1 | 0 | 0 |
| tasks-ci (`vp run ci`: 9/9 miss, all pass) | 3, 4, 6, 2 | 0 | 0 |
| api-runtime (with-postgres, 5 tests incl. in-flight drain) | 3 | 0 | 0 |
| cli-runtime (1 test) | 3 | 0 | 0 |
| web-browser (`vp run web:test`, 3 Playwright tests incl. query policy; API from `dist`) | 3 | 0 | 0 |
| db-generate-no-change (`vp run @probe/db#generate`) | 3 | 0 | 0 |
| api-runner (10 tests incl. vpx resolution) / cli-runner (6 tests) | 2 | 0 / 0 | 0 / 0 |
| cli-artifact (6 tests incl. skill content and inert rebuild) | 6 | 0 | 0 |
| api-artifact (4 tests: dist, plain Node, pnpm deploy, deployed migrate + serve) | 2 | 0 | 0 |
| web-diagnostics (two `--tsgo` gaps, tripwires hold) | 4 | 0 | 0 |
| task-cache (33 logs) | 5 | 0 | 0 |
| sources-restored (source manifest identical) | – | 0 | 0 |
| repo-status-unchanged (`git status`, evidence/ excluded) | – | 0 | 0 |

Per gate: 1 pass, 2 pass, 3 pass, 4 pass (two accepted `--tsgo` gaps, tripwired), 5 pass (Kit
environment fingerprint accepted for the local cache), 6 pass. Returned to the owner: item 4
(resolved by Q37).

Authoritative catalog: `pnpm-workspace.yaml` (sha256 `c970f8e7…124f`, last changed in
`929567d`, unchanged). Lockfile: `pnpm-lock.yaml` from this commit (sha256 `a2d66704…a202`); the only
change from `cf0efa9` is the apps/api importer move.


# Gate 5 (Vite Task) and final end-to-end run — 2026-11-08

**Gate 5 passes except one item, returned to the owner: Kit tasks fingerprint the whole
environment** (below). `verify.sh` ran every gate from a clean state twice in a row and
exited 0 both times (`final/run1.log`, `final/run2.log`, 16 steps, 182 s each). Logs:
[2026-11-08/gate5/](2026-11-08/gate5/) and [2026-11-08/final/](2026-11-08/final/). Each
log starts with the exact command and ends with `exit <status>`. Everything ran inside
`nix develop 'path:.'` with Nix Node 26.13.0, with `bun` removed from PATH; Nix supplied Node and the pnpm for direct commands; `vp run` tasks saw Vite+'s provisioned pnpm 12.9.0 first on PATH (accepted, Q37).

Added or changed:
- Root `vite.config.ts` `run.tasks`: the task graph (README "Vite Task graph"). Root
  `package.json` loses its `typecheck`/`test` scripts; they are now the `typecheck`/`test`
  tasks (a name cannot be both a script and a task).
- `apps/web/vite.config.ts`: Kit `version.name` comes from `PROBE_RELEASE` (default `dev`)
  instead of the build time, which a cached build would replay.
- `tooling/task-cache.mjs` (gate 5 checks), `tooling/side-effect.mjs` (ported from
  `stack`'s `side-effect.ts`), `tooling/record-loaded.mjs` also records Vite+ core copies.
- `verify.sh` at the probe root. `apps/web/check-diagnostics.sh` no longer calls `python3`,
  which the Nix shell does not provide (`final/attempt0-python3.log` stopped there).
- Root Vitest `testTimeout: 30_000`: once, under `vp run`, `format-lint.test.ts` took 5.6 s
  against the 5 s default. That log was overwritten when the red runs were redone.
- No dependency, catalog, lockfile or peer-rule change (the frozen install in both verify
  runs leaves `pnpm-lock.yaml` byte-identical; `inspect-resolution.mjs` exits 0).

Gate 5 (`node tooling/task-cache.mjs <dir>`; it clears the task cache first):

| Command | Exit | Log / result |
| --- | --- | --- |
| `node tooling/task-cache.mjs evidence/2026-11-08/gate5/task-cache` | 0 | `task-cache.log`, per-run logs in `task-cache/` (summary below) |
| `red.sh cli-inputs` (cli:build without declared sources) | 1 | `red-cli-inputs.log`: after the `packages/counter` edit, `cli:build` is a cache hit |
| `red.sh env-undeclared` (no `env: ['PROBE_RELEASE']`) | 1 | `red-env-undeclared.log`: `web:build` reruns but `version.json` says `dev`, not `r2` |
| `red.sh root-vp` (`vp build` instead of `vpx vp build`) | 1 | `red-root-vp.log`: the build process loads the TS7 and the TS6 core |
| `red.sh restore-listing` (no `'!apps/web'`) | 1 | `red-restore-listing.log`: deleted `build/` reruns instead of restoring (`'build' removed in 'apps/web'`) |
| `observe.sh untracked-env` | 0 | `observe-untracked-env.log`: `untrackedEnv: ['*']` does not stop the Kit env miss |
| `observe.sh vp-exec` | 0 | `observe-vp-exec.log`: `vp exec` makes the task `cache disabled` |
| `task-path.sh` | 0 | `task-path.log`: which pnpm a task sees (owner note below) |

What `task-cache.mjs` establishes (each from the runner's own `last-summary.json`):
- **Ordering.** Cold run: 8/8 miss, in the order typecheck, static, test, api:test, web:sync,
  web:check, web:build, cli:build. Config asserts `web:sync → web:check → web:build →
  web:test` and `cli:build → cli:test:artifact`, 10 uncached tasks and no package build scripts.
- **Warm and restore.** A second run is 8/8 hit (after one settle run, see below). After
  deleting `apps/web/build`, `.svelte-kit/output` and `apps/cli/.crust`, `web:build` and
  `cli:build` hit and restore 6 checked files byte-identically (server entry, `version.json`,
  CLI bundle, skills in `.crust/root/skills` and `.crust/artifacts/skills`); the restored CLI
  copy runs `--help` with exit 0.
- **Transitive source.** Appending a comment to `packages/counter/src/http.ts` makes
  typecheck, static, web:check, web:build and cli:build miss on that file; web:sync, test and
  api:test hit. `cli:build` only misses because its inputs declare `apps/cli/src/**`,
  `packages/*/src/**` and `packages/*/package.json`: the Bun embedded in Crust bundles
  without its reads being tracked (red run above).
- **New and missing files.** A new route and a removed route each make the three Kit tasks
  miss; typecheck, test, api:test and cli:build hit.
- **Toolchain identity.** Every cached task declares `flake.lock` and `pnpm-lock.yaml`;
  tracking does not see the Nix store. A `flake.lock` edit: 8/8 miss.
- **Declared env.** `PROBE_RELEASE=r2`: web:build misses on it and `version.json` is `r2`;
  the same value hits; unset rebuilds `dev`. Non-Kit tasks hit.
- **Undeclared secret.** Synthetic `PROBE_CACHE_TOKEN` (default untracked passthrough) and
  `PROBE_CACHE_SECRET` (not passed). Rotating both: typecheck, static, test, api:test and
  cli:build hit. The three Kit tasks miss (returned to owner, below).
- **No secrets or credentials in caches or artifacts.** None of the 4 secret values, and no
  private-key, npm token, AWS key or password-URL pattern, appears in the task cache
  (`cache.db`, `last-summary.json`, every `.tar.zst` decompressed) or in the build outputs;
  227 files scanned.
- **Uncached side effect.** Two `vp run side-effect` runs: both `cache disabled`, the trace
  has two lines.
- **One core per process.** `vp run --no-cache web:build` with the load hook: 7 processes,
  one core each; every web task process uses the TS6-context core, the runner the root one.
- **Persistent dev task.** `vp run api:dev` in its own process group, SIGINT to the group
  (what a terminal Ctrl-C does): `API_STOPPED`, `vp` exits 130, the port closes, no
  process carrying the run marker remains. A SIGINT to the `vp` PID alone is not forwarded;
  `vp` keeps running until the group is signalled.

Behaviour found while building the graph (all in the logs above):
- `vp run` puts only the root `node_modules/.bin` on PATH, so app-local bins run through
  `vpx`. In apps/web that includes `vp` itself; the root `vp` loads a second core.
- Uncached tasks get the full environment; cached tasks get a clean one plus Vite Task's
  default passthrough list (`*_TOKEN`, `PATH`, `HOME`, `PLAYWRIGHT_*`, ...).
- One cache entry per task: reverting an edit is another miss, not a hit on the older entry
  (`task-cache/08-transitive-revert.log`).
- Directory listings are inputs and negative globs cannot drop a parent's listing. When a
  build directory appears or disappears, tasks that scan `apps/web` or `apps/cli` (typecheck,
  static, web:sync, web:check) miss once more (`02-settle.log`, `04-restore.log`). This is
  extra work, never a stale hit. `web:build` excludes the `apps/web` listing (`'!apps/web'`)
  and all of `.svelte-kit`, which Kit regenerates from tracked sources, so a deleted build is
  restored. Producing tasks exclude their own outputs (Kit and adapter-node read what they
  write); every task excludes `evidence/**`.

Returned to owner (gate 5): **Kit tasks fingerprint the entire environment.** SvelteKit
calls `vite.loadEnv(mode, dir, '')` (`@sveltejs/kit/src/exports/vite/plugins/env-vars.js:69`,
`build/index.js:131`; sync and svelte-check load the same config). In the Vite+ core,
`loadEnv` calls `getEnvs({ prefix })` (`vite-plus-core/dist/vite/node/chunks/node.js:8092`),
which the runner records as a tracked query. With the empty prefix that covers every variable
in the runner's environment, passed through or not. Effects:
- web:sync, web:check and web:build miss whenever any variable changes, e.g. a rotated
  secret (`task-cache/21-secret-rotated.log`), `NIX_BUILD_TOP` in each new `nix develop`
  shell, or `name` exported by `nix develop` (`final/attempt1-name-env.log`, fixed in
  `verify.sh`). Across shells Kit tasks never hit.
- Variable names are stored in `cache.db` in plain text, values only as hashes (no secret
  value found). _Corrected in the fix pass (Q32):_ this line used to say that Kit receives
  every value through `getEnvs` and could inline a variable the task was never given. The spec
  review disproved that: importing an undeclared, non-passthrough variable from
  `$env/static/private` fails the build with `MISSING_EXPORT`, and the value reaches neither
  the output nor the cache. Passthrough `*_TOKEN` variables were not tested.
- `untrackedEnv: ['*']` does not help (`observe-untracked-env.log`). Not worked around;
  options are upstream (Vite+ or Kit) or accepting Kit tasks as effectively per-shell.

Owner notes (not blockers):
- **Downloaded pnpm on task PATH.** `~/.local/share/vite-plus/package_manager/pnpm/12.9.0`
  was written at 2026-11-07 22:53 -08:00, during the gate 3 server stage, by an unknown
  `vp` command. `vp run` puts it before the Nix pnpm on every task's PATH (`task-path.log`).
  With an empty, offline HOME, `vp run` uses the Nix pnpm and writes nothing. No task in
  this graph runs `pnpm`; `verify.sh` runs `pnpm` itself, outside `vp run`. The directory was
  not touched.
- **Supervisors must signal the process group** of `vp run` (or skip `vp run` for services).
- Planning README says to declare `.crust/artifacts/skills` beside `dist/`. Here `cli:build`
  declares all of `apps/cli/.crust` (release package in `.crust/root`).
- README "Approved peer exception" still names core 1.4.0; the catalog and rules are 1.5.0.

Final run (`nix develop 'path:.' -c ./verify.sh evidence/2026-11-08/final/runN`):

| Step | Gate | run1 | run2 |
| --- | --- | --- | --- |
| toolchain (Nix node v26.13.0, pnpm 12.9.0, no `bun`) | 1 | 0 | 0 |
| clean (node_modules, Kit output, builds, task cache) | – | 0 | 0 |
| install-frozen (lockfile hash unchanged) | 1 | 0 | 0 |
| peers-check | 1 | 0 | 0 |
| identity (`inspect-resolution.mjs`) | 1 | 0 | 0 |
| tasks-ci (`vp run ci`: 8/8 miss, all pass) | 3, 4, 6 | 0 | 0 |
| api-runtime (with-postgres, 4 tests) | 3 | 0 | 0 |
| cli-runtime (1 test) | 3 | 0 | 0 |
| web-browser (`vp run web:test`, 2 Playwright tests) | 3 | 0 | 0 |
| db-generate-no-change | 3 | 0 | 0 |
| api-runner (9 tests) / cli-runner (6 tests) | 2 | 0 / 0 | 0 / 0 |
| cli-artifact (5 tests) | 6 | 0 | 0 |
| web-diagnostics (two `--tsgo` gaps logged) | 4 | 0 | 0 |
| task-cache | 5 | 0 | 0 |
| sources-restored (source manifest identical) | – | 0 | 0 |

Per gate: 1 pass, 2 pass, 3 pass, 4 pass with two `--tsgo` false negatives returned to the
owner, 5 pass with the Kit environment fingerprint returned to the owner, 6 pass.
Authoritative catalog: `pnpm-workspace.yaml` (sha256 `c970f8e7…124f`, last changed in
`929567d`). Lockfile: `pnpm-lock.yaml` at `cf0efa9b52db553cf1e691e41ddba2e8f3a454ea`
(sha256 `6ba16e17…8306`), unchanged here.

# Gate 2 (dev runner) and gate 6 (CLI artifacts) — 2026-11-08

**Gate 2 passes. Gate 6 passes.** Nothing is returned to the owner from this stage. One
CLI behaviour was fixed with the supervisor's approval: Crust 0.5.6 only handles SIGINT by
default, so a CLI run by a supervisor has to pass in its own cancellation signal (below).
Logs are in [2026-11-08/gate2/](2026-11-08/gate2/) and [2026-11-08/gate6/](2026-11-08/gate6/).
Each log starts with the exact command and ends with `exit <status>`. Everything ran inside
`nix develop 'path:.'` with Nix Node 26.13.0 and Nix pnpm 12.9.0 for direct commands
(`toolchain.log`); `vp run` tasks saw Vite+'s provisioned pnpm 12.9.0 first on PATH (Q37).

Added:
- apps/api: `"dev": "vpx --watch src/main.ts"`. `src/main.ts` prints `API_STOPPED` from a
  finalizer (`Effect.acquireRelease`), so tests can see that shutdown released the layers.
  The runner tests are `test/runner/dev.test.ts` (run with `pnpm run test:runner`, Vitest
  project `runner`); their fixtures are `test/runner/{stack.ts,spawn.ts,child.js}`.
- apps/cli: `"dev": "vpx src/cli.ts"`, `"build": "crust build"`, `version` and
  `bin.stack-probe` (`crust build` requires both), and `skill({})` from `@crustjs/skills`.
  `src/cli.ts` now passes an AbortController signal that SIGTERM aborts:
  `app.execute({ signal })`, Crust's documented caller-owned cancellation. Tests:
  `test/runner/dev.test.ts` (`test:runner`) and `test/artifact/artifact.test.ts`
  (`test:artifact`, run after `pnpm run build`).
- `tooling/record-loaded.mjs`: a `node --import` hook. On exit it logs which Effect copy
  and which workspace files the process loaded. `.crust/` is gitignored.
- No dependency, catalog, lockfile or peer-rule change.

Gate 2 (`vpx` is the local bin from vite-plus 1.5.0, `apps/*/node_modules/.bin/vpx`):

| Command | Exit | Log / result |
| apps/api `pnpm run test:runner` before `dev` and `API_STOPPED` existed | 1 | `api-runner-red.log`: no finalizer output; dev script missing |
| apps/api `pnpm run test:runner --reporter=verbose` | 0 | `api-runner.log`, 9 tests (below) |
| apps/cli `pnpm run test:runner` before `dev` existed | 1 | `cli-runner-red.log` |
| same with `dev`, before the SIGTERM wiring | 1 | `cli-runner-sigterm-red.log`: on SIGTERM, both vpx and plain node die by the signal (`code: null`) with the resource log reading `acquired` and no `released` |
| apps/cli `pnpm run test:runner --reporter=verbose` | 0 | `cli-runner.log`, 6 tests (below) |
| apps/api `node …/pnpm-dev-signals.mjs` (SIGINT / SIGTERM to the PID of `pnpm run dev`) | 0 | `pnpm-dev-signals.log`: pnpm forwards both, the app prints `API_STOPPED`, no process left |
| `pnpm install --frozen-lockfile --ignore-scripts` (existing node_modules), lockfile `git diff --exit-code` | 0 | `install-frozen.log` |
| `pnpm peers check && pnpm -r peers check` | 0 | `peers-check.log` |
| `node inspect-resolution.mjs` | 0 | `physical-runtime-resolution.log`: one Effect (`effect@4.1.2`) |
| `pnpm run typecheck` / `pnpm exec vp check` | 0 / 0 | `typecheck.log`, `vp-check.log` (54 files formatted, 41 linted) |
| regressions: root `pnpm run test`, apps/api `test` and `test:runtime`, apps/cli `test:runtime`, apps/web `build` + `test:web` | 0 each | `tooling-tests.log`, `api-portable.log`, `api-runtime.log`, `cli-runtime.log`, `web-browser.log` |

What the runner tests establish:
- **Source runs.** `vpx src/main.ts` and `node --import vite-plus/register src/main.ts`
  serve the typed client. The CLI also runs through its `dev` script and through
  `node --import vite-plus/register`, giving inert `--help` and typed `set`/`get`.
  `@probe/api-client` → `@probe/counter` are `.ts` source exports and resolve through
  the pnpm symlinks to the real `packages/*/src` files. tsconfig `paths` are not used.
- **One Effect copy.** Every runner process, including each watch restart, loads exactly
  one Effect copy, the same one in all of them.
- **Source maps.** Under `vpx` and under `vite-plus/register`, the stack frame points at
  the true `stack.ts` line. If the fixture turns source maps off, the same loader reports
  a different line (the emitted JavaScript), so the source map is what makes the line correct.
- **Watch.** The `dev` script (`vpx --watch`) restarts when `packages/counter/src/http.ts`
  is edited and restored, and again for `src/main.ts`. Each old instance prints
  `API_STOPPED` before the next `API_READY`. The test restores both files in `finally`.
- **Signals.** `vpx` exec's into `node --require …/script-preload.cjs --import
  …/script-register.js <file>` (`process.execve`), so the PID is the app.
  - API: SIGINT and SIGTERM exit 130 with `API_STOPPED`, the port closes, and no process
    carrying the run marker remains. This holds for `vpx`, `vite-plus/register` and the
    watcher; the watcher also exits 130 and leaves no child.
  - CLI `wait`: SIGINT and SIGTERM exit 130 with `acquired\nreleased\n`, under `vpx` and
    under plain node.
- **Bounded propagation.** Under `vpx`, a spawned `node child.js` gets no loader
  (`execArgv: []`, no `NODE_OPTIONS`). `fork()` inherits the loader through execArgv,
  as Vite+ documents.
- **Production form.** Plain `node src/main.ts` (Node's built-in type stripping) serves
  the API without the loader. The production CLI is the gate 6 bundle.

Gate 6 (`crust build`, `runtime: node`, `artifact: package`):

| Command | Exit | Log / result |
| apps/cli `pnpm run build` without a `version` field | 1 | `crust-build-no-version.log`: `package.json version field must be a non-empty string` (`bun` was still on PATH in this run) |
| apps/cli `pnpm run test:artifact` with no `.crust/` | 1 | `artifact-red-unbuilt.log` |
| apps/cli `. no-bun-path.sh; pnpm run build` | 0 | `crust-build.log`: no `bun` on PATH; snapshot plus the `crust:skills` hook (9 files); staged `.crust/root` |
| embedded Bun facts | 0 | `embedded-bun-facts.log` (below) |
| artifact layout and imports | 0 | `artifact-facts.log` |
| apps/cli `pnpm run test:artifact --reporter=verbose` | 0 | `artifact.log`, 5 tests (below) |

- **Embedded Bun.** The host has `bun` at `/etc/profiles/per-user/cyan/bin/bun`, and
  `nix develop` keeps PATH, so `no-bun-path.sh` removes every PATH entry that contains a
  `bun`. Crust then has to use the Bun embedded in `@crustjs/crust-linux-x64`. That file is
  an ELF 64-bit x86-64 executable, dynamically linked, interpreter
  `/lib64/ld-linux-x86-64.so.2`. On this host that path is the nix-ld shim
  (`nix-ld-2.0.7/libexec/nix-ld`), which is the only reason it runs here. A Nix
  derivation must patch it (#35). No local workaround was needed.
- **Artifact.** `.crust/root/package.json` has `bin/stack-probe.js` and
  `files: [bin, skills]`. The bundle (315 KB, `#!/usr/bin/env node`) imports only `node:*`
  builtins and contains no `node_modules` or repo path. The skills are in
  `.crust/root/skills/stack-probe/` (SKILL.md plus 8 command pages). The build also leaves
  the hook output in `.crust/artifacts/skills`.
- **Artifact test.** It copies `.crust/root` to a temp dir that has no `node_modules` or
  workspace above it, and runs it with the Nix Node, with scratch `HOME` and cwd.
  - `import('effect')` from the copy fails, so the bundle runs on its own.
  - `--help` exits 0 with empty stderr and acquires no resource. It lists
    `Source: <copy>/skills/stack-probe`, which is where the runtime `skill()` extension
    resolves skills in a Crust bundle (`resolveArtifactDir`: `<package root>/skills`).
  - The skill files match the build manifest.
  - Against a running API, typed `set 9` / `get` work, with one acquire/release per
    command; invalid input acquires nothing.
  - SIGINT and SIGTERM on `wait` exit 130 with the resource released.

Notes for the owner (not blockers):
- The planning README says skills live at the "documented `.crust/artifacts/skills` build
  location". That directory only holds Crust's hook output. The release artifact is
  `.crust/root`, with the bundle in `bin/` and skills in `skills/`. Gate 5 outputs should
  declare `.crust/root` (or the whole `.crust/`).
- `skill()` defaults to `autoUpdate: true`: a bundled CLI repairs dangling links it owns in
  agent directories (project and global scope) before ordinary commands. The tests isolate
  `HOME` and cwd. Whether a Nix-installed CLI keeps this default belongs to #29/#35.
- Crust 0.5.6 wires only SIGINT to cancellation. A supervised CLI must pass
  `execute({ signal })`, as `src/cli.ts` now does. The supervisor will raise default
  SIGTERM handling upstream with the owner.
- Plain `node src/main.ts` depends on Node's type stripping, which Node refuses for files
  under `node_modules`. A deployed API that installs workspace packages into
  `node_modules` would need a build or bundle step. Not tested; packaging belongs to
  deployment/#35.
- One earlier root `pnpm run test`, run inside a long chained command, hung after `RUN` for
  about 15 minutes and was killed by the tool timeout. It left `tooling/.format-lint-*`
  behind, which was deleted. Two reruns passed in 2.5 s (`tooling-tests.log`). Cause unknown.

# Gate 3 web half and gate 4 — 2026-11-08

**Gate 3 passes.** The Kit 3.1.1 / adapter-node 6.0.1 production build runs as plain
`node build` next to the separate Node API host, driven by project-local Playwright 1.64.1
with the nixpkgs Chromium 156 (`PLAYWRIGHT_BROWSERS_PATH`, no `playwright install`).
**Gate 4 passes except two `--tsgo` false negatives, returned to the owner** (below).
Logs: [2026-11-08/gate3-web/](2026-11-08/gate3-web/) and [2026-11-08/gate4/](2026-11-08/gate4/);
each starts with the exact command and ends with `exit <status>`.

Ported from `047fb07` (behaviour, not Bun mechanics):
- `kit3-bun/*` → `apps/web`. Kit options go to `sveltekit({ adapter })` in a `vite.config.ts`
  that imports `defineConfig` from `vite-plus`; `$lib`-style imports use `#lib/*`
  (`package.json` `imports`). `probe-server.mjs` is gone: `src/hooks.server.ts` registers the
  `sveltekit:shutdown` listener, so the test runs `node build` unchanged. The loopback-only
  `/api/*` forwarder (`fetch(new Request(target, event.request))`) works on Node as written.
- `kit3-bun/browser.spec.ts` → `apps/web/browser.spec.ts`: spawns `node ../api/src/main.ts`,
  `node build` and `node ../cli/src/cli.ts`. The API host now exits 130 on SIGTERM
  (gate 3 server half), so the test expects 130 there; the Kit server exits 0.
- `kit3-bun/check-diagnostics.sh` → `apps/web/check-diagnostics.sh`, extended with rename,
  used-component and `#lib` cases. `tooling/architecture.mjs` + test → Node/Vitest, using
  `parseSync` (`vite/rolldown/utils`) and `ResolverFactory` (`vite/rolldown/experimental`)
  from the Vite+ core instead of `oxc-parser` and `Bun.resolveSync`, and `fs.globSync`.
  `tooling/format-lint.test.ts` now drives `vp fmt` / `vp lint`. `.oxfmtrc.json` /
  `.oxlintrc.json` → `fmt` / `lint` blocks in the root `vite.config.ts`.

Dependency changes: apps/web gains `@probe/api-client` and `@types/node`; the root gains
`svelte` (for `svelte/compiler` in `tooling/architecture.mjs`). Fresh strict install,
frozen reinstall and peer checks pass; the lockfile diff is those three entries only.
`inspect-resolution.mjs` now also loads `@probe/api-client` in the apps/web process.

Gate 3 (web), from `apps/web` unless noted:

| Command | Exit | Log / result |
| fresh `pnpm install --ignore-scripts` (root; lock and node_modules deleted) | 0 | `install-fresh.log` |
| `pnpm install --frozen-lockfile --ignore-scripts` from clean node_modules | 0 | `install-frozen.log` |
| `pnpm peers check && pnpm -r peers check` | 0 | `peers-check.log` |
| `node inspect-resolution.mjs` (root) | 0 | `physical-runtime-resolution.log`: apps/web process loads one TS6-context core, one vitest, one effect |
| `pnpm run build` with a temporary `node:fs` import in a client page | 1 | `build-boundary-red.log`: `Server modules in browser: __vite-browser-external` |
| `pnpm run build` (`vp build`, adapter-node) | 0 | `build.log` |
| inventory check of `build/client/probe-browser-modules.json` | 0 | `bundle-inventory.log`: 319 client modules, shared client source present, no platform-node/sql-pg/drizzle/`packages/db`/`node:` module |
| grep of bare imports in `build/**/*.js` | 0 | `build-externals.log`: only `effect`, `effect/http`, `effect/http-api` stay external |
| `pnpm run test:web --reporter=list` | 0 | `browser.log`: 2 passed (SIGINT, SIGTERM) |
| `pnpm exec playwright test --list && pnpm exec vp test run --passWithNoTests` | 0 | `discovery.log`: Playwright lists the 2 browser tests; Vitest finds no files (`include: src/**/*.test.ts`) |
| browser test (SIGTERM case) with one QueryClient shared across requests | 1 | `red-shared-query-client.log`: concurrent SSR for `beta` lacks `api-owner">beta` |
| same with `staleTime: 0` | 1 | `red-duplicate-read.log`: one browser read of `/api/value` after hydration (expected none) |
| same without `useHydrate` | 1 | `red-no-hydrate-ssr.log`: SSR lacks the API data |
| same with the `/slow` response outlasting `SHUTDOWN_TIMEOUT` | 1 | `red-drain-timeout.log`: `other side closed` |
| same with the forwarder requiring `localhost` | 1 | `red-forwarder-loopback.log`: SSR 500 |
| apps/api `pnpm run test` / `pnpm run test:runtime`, apps/cli `pnpm run test:runtime` after `vp fmt` | 0 / 0 / 0 | `api-portable-after-fmt.log`, `api-runtime-after-fmt.log`, `cli-runtime-after-fmt.log` |

`browser.spec.ts` checks: concurrent cookie-scoped SSR (alpha 11, beta 22) through Kit's
request-specific `fetch` and a per-request QueryClient; hydration with zero browser reads
and one server read per owner; mutation then refresh (one browser read, value 42); CLI and
web share the HttpApi through the Kit forwarder; client navigation keeps the document;
`/api/value` and `/echo` reject invalid payloads with 400; an in-flight `/slow` response
finishes after SIGINT/SIGTERM, the server exits 0 and logs `DRAINED_<signal>`. The `red-*`
runs each apply one temporary edit (shown at the top of the log) and ran before `vp fmt`
reformatted the sources.

Gate 4, from `apps/web` unless noted:

| Command | Exit | Log / result |
| versions | 0 | `toolchain-web.log`: Node 26.13.0, `typescript` 6.0.3 (companion), `@typescript/native` 7.0.2, svelte-check 4.7.8, Oxfmt 0.76.0, Oxlint 1.91.0 |
| svelte-check `--tsgo` (incremental, plain, cache deleted) and the standard engine on a missing `.svelte` import | 0 / 0 / 0 / 1 | `tsgo-missing-import-modes.log` |
| `./check-diagnostics.sh <dir>`, twice | 0 / 0 | `diagnostics-run1.log`, `diagnostics-run2.log`; per-step logs in `diagnostics-run{1,2}/` |
| root `pnpm run typecheck` (TS 7 over apps/api, apps/cli, packages) | 0 | `typecheck.log` |
| root `pnpm exec vp fmt --check` before formatting | 1 | `fmt-check-red.log`: 15 files, incl. the ported `+page.svelte` / `+layout.svelte` and the server-half sources |
| root `pnpm exec vp fmt` then `pnpm exec vp fmt --check` | 0 / 0 | `fmt-write.log`, `fmt-check.log`: 47 files |
| root `pnpm exec vp lint` | 0 | `lint.log` |
| root `pnpm exec vp check` | 0 | `vp-check.log`: 47 files formatted, 34 linted |
| `pnpm run check` after all edits | 0 | `web-check-final.log` |
| root `pnpm run test tooling/architecture.test.ts` with the unmodified Bun `architecture.mjs` | 1 | `architecture-red.log`: `oxc-parser` not installed (and it uses `Bun.Glob`) |
| root `pnpm run test tooling/format-lint.test.ts` before `categories.correctness: 'error'` | 1 | `format-lint-red.log`: Oxlint reports `no-const-assign` as a warning and exits 0 |
| root `pnpm run test --reporter=verbose` | 0 | `tooling-tests.log`: architecture (9 allowed files, 12 fixtures rejected: server import from TS/Svelte instance/module scripts, re-export, dynamic and `import()` type, relative and tsconfig-path shortcuts, computed import, `require`, Svelte syntax error, type-only cycle); format/lint (Svelte red → `vp fmt` → green; `vp lint` rejects a TS error, a type-only cycle and a Svelte `<script>` error) |

Diagnostic sequence (`--tsgo --incremental`, `--fail-on-warnings`), each red then green:
TS error (02), Svelte script type error (03), a11y `a11y_missing_attribute` (04), compiler
syntax error (05), renamed file reports only the new name (06), deleted file leaves no stale
diagnostic (07), relatively imported component prop error (09, green at 08/11), final green (13).

Returned to owner (gate 4), not worked around; logs `10-…-gap.log` and `12-…-gap.log`:
- A relative import of a `.svelte` file that no longer exists (component renamed, importer
  not updated) passes `--tsgo`, with or without `--incremental` and with the cache deleted
  (`tsgo-missing-import-modes.log`, exits 0 / 0 / 0). The TS6 standard engine reports
  `Cannot find module '../../lib/Badge.svelte'`. The import
  appears to fall back to the ambient `*.svelte` shim; same family as language-tools#3142,
  #3170 and #3174 (b). No exact upstream issue found by title search.
- language-tools#3142 reproduces: a component imported through `#lib/*.svelte` with a wrong
  prop type passes `--tsgo`; the standard engine reports `Type 'string' is not assignable to
  type 'number'`. The fixture imports
  components relatively, as recommended while #3142 is open.
The standard-engine runs are comparison only; TS6 is not used as a second checker.

Not hit: #3157 (deleted components under non-incremental `--tsgo`; the gate uses
`--incremental`) and #3185 (step 05 exits 1). Oxlint lints Svelte `<script>` blocks only;
the format/lint test shows a template `const` reassignment passes `vp lint`, so no Svelte
template-lint coverage is claimed (svelte-check covers templates). Type-aware linting
(`typeAware`/`typeCheck`) is not enabled.

Notes:
- adapter-node 6 bundles devDependencies and Svelte libraries, not other `dependencies`:
  `build/` imports `effect` at runtime, so `node build` needs apps/web's node_modules.
  Packaging the web artifact belongs to deployment/#35.
- The architecture gate is exercised on its fixture tree only. On the real probe it would
  need Kit's virtual modules (`$app/*`, `./$types`) to resolve; not attempted.
- Not run here: gate 2 (`vpx`), Vite Task caching (gate 5), `crust build` and skills (gate 6).

# Gate 3, server half — 2026-11-08

**Passes.** Native Effect/Postgres checks, the Node API host and the Crust CLI run on
Nix Node 26.13 through `vp test` (Vitest 5.1.0, `@effect/vitest` 4.1.2) and plain `node`.
Logs are in [2026-11-08/gate3-server/](2026-11-08/gate3-server/); each starts with the
exact command and ends with `exit <status>`. The Kit/browser half of gate 3 is not done.

Ported from `047fb07` (behaviour, not Bun mechanics):
- `packages/{counter,auxiliary,api-client,db}` under `@probe/*`. Imports moved to
  `effect/http` and `effect/http-api`.
- One schema collection and one history. The stack fixture's separate `migrations/`
  is gone: `probe_records` now lives in `packages/auxiliary/src/schema.ts`. After
  `drizzle-kit up` (v8 → v9 snapshot), generate reported no change; adding the table
  produced `20261108065341_probe_records` (same SQL as the old stack migration); a
  repeat generate reported no change.
- `stack/runtime/sql.test.ts`, `restore.sh`, `migrate.ts`, `db.ts` → `apps/api`
  (`test/runtime/sql.test.ts`, `test/runtime/restore.test.ts`, `src/migrate.ts`,
  `src/db.ts`). `stack/api.ts` + `serve.ts` → `apps/api/src/{api,main}.ts` on
  `NodeHttpServer` + `HttpRouter.serve`. `stack/cli.ts` + `runtime/cli.test.ts` →
  `apps/cli`. `portable/clock.test.ts` → `apps/api/test/portable/`.
- Postgres is a throwaway Nix `postgresql_18` 18.6 cluster from `with-postgres.sh`
  (temp dir, 127.0.0.1, random port, deleted on exit; `pg-cleanup.log`), not Docker.

Differences from the Bun fixture, all observed here:
- No `pg`: the out-of-band observer is a second `PgClient` layer with its own
  `application_name`.
- Runtime SQL tests use `it.live`. Under `it.effect` the TestClock never fires
  `Effect.timeout`, so the interruption check waited the full 10 s `pg_sleep`.
- `Effect.never` holds no Node handle: `await Effect.runPromise(Effect.never)` exits 13
  (unsettled top-level await, `effect-never-node.log`). The CLI `wait` command now
  sleeps on a real timer (`Effect.sleep('1 hour')`) until SIGINT.
- The API host exits 130 on SIGTERM (Effect `runMain` default teardown for an
  interrupted main fiber). A service unit must treat 130 as a clean stop or the host
  needs a custom teardown; that choice belongs to deployment.
- Not ported in this stage: skill generation and the CLI build (later stage), and
  `runtime/identity.test.ts` (covered by `inspect-resolution.mjs`, whose apps/api and
  apps/cli entries now also load `@probe/api-client` and their test entries).

| Command (in `nix develop 'path:.'`) | Exit | Log / result |
| fresh `pnpm install --ignore-scripts` (lock and node_modules deleted) | 0 | `install-fresh.log`: 8 workspaces, strict peers |
| `pnpm install --frozen-lockfile` from clean node_modules | 0 | `install-frozen.log` |
| `pnpm peers check` / `pnpm -r peers check` | 0 / 0 | `peers-check.log` |
| `node inspect-resolution.mjs` | 0 | `physical-runtime-resolution.log`: effect 1 physical copy; api/cli processes load one TS7 core, one vitest, one effect; `expect` identity true in apps/api |
| `pnpm run generate` (packages/db) before `up` | 1 | `drizzle-generate-before-up.log`: snapshot not latest, run `drizzle-kit up` |
| `pnpm run up` (packages/db) | 0 | `drizzle-up.log` |
| `pnpm run generate` after up / after adding `probe_records` / repeat | 0 / 0 / 0 | `drizzle-generate-after-up.log` no change; `drizzle-generate-records.log` new migration; `drizzle-generate-repeat.log` no change |
| `pnpm run test:runtime` (apps/api) before `probe_records` existed | 1 | `sql-red.log`: red; `records` undefined and table missing (the test still used `it.effect` then) |
| `pnpm run test --reporter=verbose` (apps/api, portable project) | 0 | `portable.log`: scoped TestClock finalizer |
| `pnpm run test:runtime --reporter=verbose` (apps/api) | 0 | `api-runtime.log`: codecs (null/timestamptz/jsonb/text[]) + Effect Schema decode, bound hostile parameters, rollback, repeat migration = same history, interruption (150 ms timeout, connection healthy < 2.5 s, no active `pg_sleep`), zero app connections after Layer close; failed migration exits non-zero, no table, history unchanged; typed client per-request fetch/cookie isolation, invalid payload 400, SIGTERM exit 130 in < 3 s with an idle keep-alive, port closed; pg_dump/pg_restore rows + history identical |
| `pnpm run test:runtime` (apps/cli) before `src/cli.ts` existed | 1 | `cli-red.log` |
| `pnpm run test:runtime --reporter=verbose` (apps/cli) | 0 | `cli-runtime.log`: inert help (no resource, no API request), invalid input (stderr only, no resource, 0 requests), typed get/set/get, clean stdout/stderr, acquire/release per command, SIGINT exit 130 with finalizer |
| `pnpm run typecheck` (root, `tsc` 7.0.2 `--noEmit`) | 0 | `typecheck.log` |
| same with a temporary wrong payload type | 1 | `typecheck-negative.log`: TS2322 |
| `node src/migrate.ts` with a non-local URL / with no URL | 1 / 1 | `db-guard-negative.log`, `db-guard-unset.log` |

Lockfile note: the fresh install re-resolved the TS7-context `@vitest/browser` and
`@vitest/browser-preview` to the TS7-context Vitest (they referenced the TS6-context
Vitest before). Runtime identity still passes in every process.

Not run here: gate 2 (`vpx`), the Kit/adapter-node browser half, Oxlint/Oxfmt and
architecture negatives, Vite Task caching, `crust build` and skills.

# Gate 1 refresh — 2026-11-08

**Gate 1 passes.** Logs are in [2026-11-08/](2026-11-08/).

Changes from 2026-11-02, all newest stable at least 24h old at 2026-11-08 06:44Z:
- Vite+ 1.4.0 → 1.5.0 (core alias 1.5.0, still versioned 1.x; vite-plus#2806 open), Vitest 5.0.5 → 5.1.0.
- effect/@effect/* 4.1.1 → 4.1.2 (a fresh install had started resolving
  `@effect/platform-node-shared@4.1.2`, which needs `effect ^4.1.2`), svelte-check 4.7.8, @tanstack/svelte-query 6.4.1.
- nixpkgs `1c89083` → `f9a75f4`; Node 26.13.0, pnpm 12.9.0 and playwright-driver 1.64.1 unchanged, so `@playwright/test` stays 1.64.1.
- apps/web declares `vite-plus` (owner decision): its processes resolve Vite+, Kit,
  the Svelte plugin and vitefu to the same TS6-context core.
- `inspect-resolution.mjs` requires one Effect copy on disk and one copy of each of
  Effect, Vitest and the core per process. Core and Vitest keep one copy per
  TypeScript context on disk until the TS6 companion is removed.

| Command | Exit | Result |
|---|---|---|
| `nix flake update` | 0 | nixpkgs `f9a75f4` |
| fresh `pnpm install` without the peer exception | 1 | the same 5 consumers fail: vitest@5.1.0, @vitest/mocker@5.1.0, vitefu@1.1.3, @sveltejs/vite-plugin-svelte@7.3.1, @sveltejs/kit@3.1.1 |
| fresh `pnpm install` with re-derived entries (`>vite`: 1.5.0) | 0 | strict peers |
| `pnpm install --frozen-lockfile` from clean node_modules | 0 | |
| `pnpm peers check` / `pnpm -r peers check` | 0 / 0 | |
| throwaway consumer peering `vite@^7` (fresh install) | 1 | still rejected; cleanup frozen install + peers check exit 0 |
| `node inspect-resolution.mjs` | 0 | effect 1 physical copy; root process: core TS7, vitest, effect, shared `expect`; apps/web process: core TS6, vitest, effect; api/cli: effect only |

Not run here: `pmOnFail` and Crust embedded-Bun checks (unchanged since 2026-11-02), browsers, builds, gates 2-6.

# Gate 1 upgrade — 2026-11-02

**Returned to owner: Vite+ core has two physical copies.** Strict fresh install,
frozen reinstall and `pnpm peers check` pass with the owner-approved narrow peer
exception. Effect and Vitest each have one physical and runtime copy. No
workaround was applied for the core duplicate. Gates 2-6 not started; `apps/*`
and `packages/db` are manifests only.

Logs are in [2026-11-02/](2026-11-02/); hashes of the checked-in inputs are in
`2026-11-02/checkpoint.sha256`. Older files in this directory are history.

## Version changes

Newest stable version at least 24 hours old on 2026-11-02 ~06:40Z (registry
re-checked at run time; `minimumReleaseAge: 1440`).

| Package | Before | Now |
| --- | --- | --- |
| Node (Nix) | 24.20.0 (`nodejs_24`, pinned rev) | 26.13.0 Lithium LTS (`nodejs_26`, `nixos-unstable` locked at `1c89083`) |
| pnpm (Nix) | 12.3.4 (`pnpm`) | 12.9.0 (`pnpm_12`; npm has 12.16.1, nixpkgs lags) |
| vite-plus / core alias | 1.0.0-rc.0 | 1.4.0 |
| vitest | 5.0.1 | 5.0.5 (Vite+ 1.4.0 bundled) |
| effect, @effect/platform-node, sql-pg, vitest | 4.0.0-rc.117 | 4.1.1 (4.1.2 is under 24 h old) |
| drizzle-orm, drizzle-kit | 1.0.0-rc.5-ab785fc | 1.0.0-rc.5 (tagged) |
| @sveltejs/kit / adapter-node | 3.0.0-next.27 / 6.0.0-next.12 | 3.1.1 / 6.0.1 |
| svelte / vite-plugin-svelte | 5.57.1 / 7.3.0 | 5.57.3 / 7.3.1 |
| svelte-check | 4.7.6 | 4.7.7 (4.7.8 eligible after 2026-11-02 18:04Z) |
| @tanstack/svelte-query | 6.2.4 | 6.3.6 (6.3.7 eligible after 2026-11-02 10:08Z) |
| @playwright/test | 1.63.0 | 1.64.1 (= nixpkgs `playwright-driver`) |
| Crust core / extensions / skills | 0.4.1 | 0.5.6 |
| @crustjs/effect | 0.1.3 | 0.2.3 |
| @crustjs/crust | absent | 0.5.6 (apps/cli devDependency) |
| typescript / svelte-api typescript | 7.0.2 / 6.0.3 | unchanged; `@typescript/native` only in apps/web |
| Removed | | `@nubjs/runner`, `alchemy` + `infra/`, `pg`, root `@typescript/native`, Crust `minimumReleaseAgeExclude` |

`pg` is removed because `@effect/sql-pg` 4.x ships its own client, drizzle's
effect-postgres driver does not import `pg`, and no workspace needs it at gate 1.
`drizzle-kit` moved to the new `packages/db` (`@probe/db`). `@types/node` was not
added: no workspace typechecks Node code yet.

## Commands and outcomes

All from `prototypes/node-vite-nub/`; installs use `--ignore-scripts`.

| Command | Exit | Log / outcome |
| --- | --- | --- |
| `nix flake update --flake 'path:.'` | 0 | `nix-flake-update.log`: nixpkgs `00455b0` → `1c89083` (2026-10-30) |
| toolchain check before `packageManager` was changed | 0 | `nix-toolchain-before-pin.log`: Nix pnpm 12.9.0 silently ran 12.3.4 from `packageManager` (default `pmOnFail: download`) |
| toolchain check (`node --version`, LTS, `pnpm --version`, paths, Playwright env) | 0 | `nix-toolchain.log`: Node v26.13.0 Lithium, pnpm 12.9.0, browsers path set, `playwright-driver` 1.64.1 |
| `pnpm --version` with `packageManager: pnpm@12.3.4` (temp copy) | 1 | `pm-on-fail-negative.log`: `ERR_PNPM_BAD_PM_VERSION`; `pmOnFail: error` enforces the pin |
| fresh `pnpm install` without the peer exception | 1 | `install-fresh-no-exception.log`: `ERR_PNPM_PEER_DEP_ISSUES`, five consumers (below) |
| fresh `pnpm install` (lockfile and node_modules deleted) | 0 | `install-fresh.log`: strict peers, 168 packages |
| `pnpm install --frozen-lockfile` from clean node_modules | 0 | `install-frozen.log` |
| `pnpm peers check` and `pnpm -r peers check` | 0, 0 | `peers-check.log`: no issues |
| narrow-exception negative test, fresh install + `pnpm -r peers check`, peer `^7.0.0` | 1, 1 | `narrow-exception-negative.log` |
| same with peer `^8.0.0` | 1, 1 | same log: unlisted consumers fail even on a Vite-8 range |
| after removing the throwaway packages: frozen install, `pnpm -r peers check` | 0, 0 | same log; lockfile restored byte-identical (`cmp`) |
| `node inspect-resolution.mjs` | 1 | `physical-runtime-resolution.log`: fails only on two core copies |
| `pnpm exec crust --version` in `nix develop -i` (no host `bun` on PATH) | 0 | `crust-embedded-bun.log`: `crust v0.5.6` via embedded Bun |
| `python3 preflight.py` | 0 | `preflight.log`, registry JSON and `candidate-summary.json` in `2026-11-02/` |

Every command above ran inside `nix develop 'path:.'` except `nix flake update`
and the `nix eval` / `nix run nixpkgs#file` / `readlink` lines in the logs.

## Narrow peer exception

The fresh install without an exception logged exactly these failures
(`install-fresh-no-exception.log`), each `unmet peer vite`, `Installed: 1.4.0`:

| Entry in `peerDependencyRules.allowedVersions` | Logged range |
| --- | --- |
| `'@sveltejs/kit@3.1.1>vite': 1.4.0` | `^8.0.12: @sveltejs/kit@3.1.1` |
| `'@sveltejs/vite-plugin-svelte@7.3.1>vite': 1.4.0` | `"^8.0.0-beta.7 \|\| ^8.0.0": @sveltejs/vite-plugin-svelte@7.3.1` |
| `'@vitest/mocker@5.0.5>vite': 1.4.0` | `"^6.0.0 \|\| ^7.0.0 \|\| ^8.0.0": @vitest/mocker@5.0.5` |
| `'vitefu@1.1.3>vite': 1.4.0` | `"^3.0.0 \|\| … \|\| ^8.0.0": vitefu@1.1.3` |
| `'vitest@5.0.5>vite': 1.4.0` | `"^6.4.0 \|\| ^7.0.0 \|\| ^8.0.0": vitest@5.0.5` |

No `vitest` peer failed, so there is no `>vitest` entry. Core 1.4.0 declares
`bundledVersions.vite` 8.3.5, which satisfies every logged range; the failure is
the alias-version comparison tracked in vite-plus#2806.

Negative test: throwaway `packages/vite7-probe` (peer `vite`) injected into
throwaway `packages/vite7-host` (depends on `vite: catalog:`). Fresh strict install
fails with `unmet peer vite … Installed: 1.4.0 … @probe/vite7-probe@0.0.0` for
`^7.0.0` and for `^8.0.0`. Both packages were removed afterwards.

An install over an existing lockfile (preliminary attempt; no transcript was kept)
reported "Already up to date" and exited 0 with the throwaway packages present; only a fresh install validates peers. Frozen
success is still not evidence of strict peer resolution.

## Identity findings

`inspect-resolution.mjs` now records physical providers (real directory each
declaring package links to) and runtime copies (a resolve hook while importing
each workspace's identity-relevant entries in one Node process per workspace).

- **effect: 1 physical copy** (`effect@4.1.1`) for all 10 consumers, including
  Crust's adapter, platform-node(-shared), sql-pg, `@effect/vitest`, drizzle-orm
  and all four workspaces. Runtime: one copy in every process.
- **vitest: 1 physical copy.** Consumers: `@effect/vitest`, `vite-plus`,
  `@vitest/browser`, `@vitest/browser-preview`, `@vitest/ui` and the root. At
  runtime `@effect/vitest`, `vite-plus/test` and `vitest` share one `expect`.
  The old second copy is gone: every Vitest consumer is now in the root's TS7
  peer context, and nothing in apps/web's TS6 context depends on Vitest.
- **vite (core alias): 2 physical copies.** Core has an optional `typescript`
  peer (`^5 || ^6 || ^7`). The root, `vite-plus`, `vitest` and `@vitest/mocker`
  use the TS 7.0.2 context; apps/web, Kit, the Svelte plugin and vitefu use the
  TS 6.0.3 (`svelte-api`) context. Each process that imported core (root and apps/web; the API and CLI processes
  loaded only Effect) loaded one core copy, but
  a Vite+ command in apps/web would load core from `vite-plus` (TS7) while Kit's
  plugin imports core (TS6). Per the stop rule this is returned to the owner; no
  override, dedupe setting or catalog change was tried.

## Crust embedded Bun

`@crustjs/crust` 0.5.6 has no install script; its Node launcher spawns
`@crustjs/crust-linux-x64/bin/crust-bun-linux-x64`, a generic dynamically linked
ELF (interpreter `/lib64/ld-linux-x86-64.so.2`). It ran here (`crust --version`)
with no `bun` on PATH because this host's `/lib64/ld-linux-x86-64.so.2` is the
nix-ld shim. Inside a Nix derivation it will need `autoPatchelfHook` (#35). No
`crust build` was run: there is no CLI source yet.

## Not checked

No application code, typecheck, lint/format, tests, `vpx`, SQL, browser or Vite
Task gate ran. Playwright browsers were only listed, not launched. aarch64-darwin
not covered. pnpm docs mark `peerDependencyRules` deprecated in favour of `:peer`
overrides (12.17+); it works on 12.9.0.

---

# Prerequisite checkpoint — 2026-09-24

**Blocked on Vite alias peer validation; physical Vitest inventory also has two paths.**
No compatible stack or Nub adoption declared. Issue #32 remains claimed/open.
The owner chose upstream-only investigation; [findings](upstream-investigation.md)
establish no verified strict-peer solution for the current published bundle.

Worktree: `/home/cyan/dev/github.com/chenxin-yan/os-prototypes/node-vite-nub`.
Branch: `probe/node-vite-nub`, base `1b2304b`. Assets are local, uncommitted and
unpublished. Main and the original Bun probe remain unchanged/clean.

## Executed commands and outcomes

Commands below run from `prototypes/node-vite-nub/` in that worktree.

| Command | Exit | Evidence / interpretation |
| --- | --- | --- |
| `python3 preflight.py` | 0 | `../preflight.log`, registry JSON here; metadata/archive integrity only |
| `nix flake lock 'path:.'` | 0 | `../flake.lock`; nixpkgs `00455b0a3690d3f5dc61e9aef4277dc86235b73f` |
| Initial `nix develop 'path:.' …` | 1 | `nix-toolchain.log`; probe-author mistake: Rust pnpm package has no `nodejs` override argument |
| Corrected toolchain command below | 0 | `nix-toolchain-final.log`: Nix Node 24.20.0 / Krypton LTS and pnpm 12.3.4 |
| `nix develop 'path:.' -c pnpm install --ignore-scripts` | 1 | `install.log`: four Crust versions fail the 24-hour release-age gate |
| Same command after owner-approved exact age exceptions | 1 | `install-approved-age.log`: age passes; Vite peer requirements fail |
| Same command with official ranged `vite@*` / `vitest@*` overrides | 1 | `install-official-ranged.log`: same Vite peer failure |
| `nix develop 'path:.' -c pnpm install --frozen-lockfile --ignore-scripts` | 0 | `frozen-install.log`: **resolution skipped**; does not erase the fresh-install peer failure |
| `nix develop 'path:.' -c node inspect-resolution.mjs` | 1 | `physical-resolution.log`: one Effect path across 22 installed dependency consumers, **two physical Vitest paths**; inventory, not live runtime identity |
| `nix develop 'path:.' -c pnpm -r peers check` | 1 | `peers-check.log`: explicit peer validation fails after the frozen installation |

Toolchain command:

```sh
nix develop 'path:.' -c bash -c 'set -eu; node --version; node -p "JSON.stringify({execPath:process.execPath,lts:process.release.lts})"; pnpm --version; command -v node pnpm'
```

The shell provides Node/pnpm only; this is not a hermetic environment or full Nix
distribution proof. All installation attempts explicitly disabled lifecycle scripts;
none were approved or tested. The resolution inspector reads manifests and uses
Node resolution/realpaths without loading application or infrastructure modules.

## Release-age decision — resolved by the owner

Initial installation rejected Crust core/extensions/skills 0.4.1 and Effect adapter
0.1.3 as younger than 24 hours. The owner explicitly approved **only those four
exact exceptions** in this probe. `minimumReleaseAge: 1440`, strict age enforcement
and strict peers remain enabled. The exception is not permission to weaken peers,
patch packages, downgrade candidates or change the runtime/runner.

## Confirmed peer-validation blocker

With the documented core alias, pnpm sees `vite` as
`@voidzero-dev/vite-plus-core@1.0.0-rc.0`. Consumers require Vite-version ranges:

- Vitest 5.0.1 and its mocker: Vite 6/7/8 ranges.
- vitefu 1.1.3, Svelte Vite plugin 7.3.0 and Kit 3.0.0-next.27: ranges including Vite 8.
- Alchemy/cloudflare-runtime 2.0.0-beta.79: ranges including Vite 8.

The unmodified core manifest declares `bundledVersions.vite: 8.3.0`. This is an
observed alias/package-metadata validation mismatch, **not an observed Vite 8
runtime incompatibility**. Both the local-CLI bare override and migration-rules
`@*` override forms fail strict installation. Current configuration retains `@*`
so catalog importer references are preserved, following upstream migration rules.

[Upstream Vite+ #1021](https://github.com/voidzero-dev/vite-plus/issues/1021)
records the same class of mismatch. Maintainers recommend `peerDependencyRules`
`allowAny`; their comments are saved in `vite-plus-1021.json`. That broad exception
would stop validating actual Vite compatibility, so it has **not** been added.
Neither has `strictPeerDependencies: false`, a `.pnpmfile` hook, a manifest patch,
or an independently installed Vite substitution.

**Owner decision: investigate upstream only, without local peer exceptions.**
The shipped Vite+ migrator itself installs blanket `allowAny` / `allowedVersions`
rules; pnpm 12.3.4's source confirms the alias-version comparison and skipped peer
validation on frozen installs. A published supported strict-peer solution was not
established. See [the version-matched investigation](upstream-investigation.md).
The owner subsequently authorized publishing the support request:
[Vite+ #2806](https://github.com/voidzero-dev/vite-plus/issues/2806). Its body and
open state were verified; `upstream-issue.md`, `reproduce-strict-peers.sh` and
`minimal-strict-peers.log` preserve the report and framework-free reproduction.
Both minimal install and explicit peer check exit 1. No patch or workaround applied.

## Frozen success is not acceptance

After strict resolution failed, pnpm still left an application lockfile and linked
packages. Frozen reinstall exits 0 with “resolution step is skipped.” Therefore
its green exit is **not** evidence that fresh strict peer resolution passes.
The first age-failed run had only a 101-line package-manager/environment lock;
subsequent attempts expanded the same file into the application dependency graph.
The current catalog/lock hashes are in `checkpoint.sha256`, but no authoritative
immutable **passing** catalog exists yet.

## Physical identity finding

`inspect-resolution.mjs` checks installed dependency/peer consumers. The present
install resolves one Effect 4.0.0-rc.117 path across 22 dependency consumers,
including native Drizzle, Crust's adapter, Effect's helper and Alchemy integrations.
It resolves **two physical Vitest 5.0.1 paths**, despite exact version alignment.
The helper and Vite+ currently point at the same one; browser/browser-preview
consumers span both. Lockfile peer contexts show Vite core instantiated with TS6
and TS7 separately and corresponding Vitest contexts. Runtime state identity and
all API/CLI/web workspace routes remain untested; do not confuse matching version
strings or this limited physical inspection with the full identity gate.

## Other source observations, not executed gates

- Vite+ 1.0.0-rc.0 bundles Vitest 5.0.1, Oxlint 1.85.0 and Oxfmt 0.70.0.
- Standalone Nub candidate: 0.9.3. Metadata/archive inspected, but no source-export,
  symlink/tsconfig, source-map, watch/restart, propagation or signal check ran.
  Recommendation: **not adopted; evaluation blocked by prerequisite failure**.
- Published `@crustjs/crust@0.4.1` still uses Bun for compilation/snapshots, including
  Node artifacts (`resolveBunBuildRunner` in its unmodified `dist/index.js`). This
  is confirmed source behavior, not a build reproduction. That builder package
  is not in the candidate catalog. Account for it before selecting the CLI build
  path; no Bun exception or Crust patch is authorized. Selected core/skills and
  Vite+ bundling still need executable evaluation.

## Remaining acceptance gates

All issue checkboxes remain unchecked. Full strict installation, runtime identity,
SQL/migrations/restore/cleanup, shared HttpApi/SSR/browser, diagnostics/stale cleanup,
architecture/browser safety, Vite Task cache/shutdown behavior, Nub and standalone
Node CLI artifacts remain unverified. No historical pass was reused as Node proof.

No real account/credentials, database/container, hosted provisioning, production
scaffold, deployment or verification-pointer change. No application runtime tests,
typecheck, lint/format, SQL, browser or cache gates were run. Python syntax, JSON
manifest/flake-lock parsing, authored evidence whitespace and checkpoint hash checks
passed; these are evidence hygiene, not application compatibility tests.

## Sources

- [Vite+ local alignment](https://viteplus.dev/guide/local-cli#manual-installation)
- [Vite+ ranged override rules](https://viteplus.dev/guide/migrate-rules#vite-and-overrides)
- [Upstream alias mismatch and workaround](https://github.com/voidzero-dev/vite-plus/issues/1021)
- [pnpm 12 peer validation](https://pnpm.io/settings/peer-dependencies)
- [pnpm 12 release-age settings](https://pnpm.io/settings/dependency-resolution#minimumreleaseage)
- [Nub standalone runner 0.9.3](https://github.com/nubjs/nub/blob/v0.9.3/npm/runner/README.md)
- [Crust build/runtime distinction](https://crustjs.com/docs/guide/build-and-distribution#programmatic-builds)
- [Node support schedule](https://github.com/nodejs/Release/blob/main/schedule.json)
