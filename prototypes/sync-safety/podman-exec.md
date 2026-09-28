# THROWAWAY — Mac Podman exec capacity diagnosis

This diagnoses the two interrupted [scan-cycle regression runs](scan-cycles.md), not Sync application behavior. No host/VM configuration, package, application protocol or retry policy was changed.

The [captured reproduction, counters and control results](podman-exec-results.txt) accompany this report; diagnostic NUL bytes are escaped as `\u0000`.

## Confirmed cause

The Mac CLI is Podman **5.8.7**, but its VM server is **5.6.0**, with Fedora's conmon **2.1.13**, crun **1.22**, and Linux **6.15.6-200.fc42.aarch64**. The VM has 2 GiB RAM. Its journal records `Failed to fork the create command Resource temporarily unavailable` at the two regression failures.

A standalone reproduction removed Node, Postgres and every Sync operation: an inert container used the already-cached image with `/bin/sleep` as its entry point; a serial loop ran `podman exec -i os-sync-exec-probe /bin/cat`, sending and checking `probe\n`. Calls 1–1070 succeeded; **call 1071 exited 125 after 274.61 seconds**, with the same empty-conmon/JSON parse error. At failure, that container's **conmon scope** had `pids.current=2142`, `pids.max=2142`, and `pids.events: max 1`. This is the monitor scope's task limit, not Postgres's connection limit or the container's configured process limit.

The accumulation is **delayed cleanup, not a demonstrated unbounded leak**. A surviving conmon's actual argv included `--exit-delay 300`; its parent waited in `do_wait` with only stdin/stdout/stderr open to `/dev/null`, while its child waited in `hrtimer_nanosleep`. These are two processes, not two threads of one monitor. Source inspection explains why they remain after the command succeeds:

- Podman v5.6.0's [exec creation handler](https://github.com/containers/podman/blob/v5.6.0/pkg/api/handlers/compat/exec.go) assigns `runtimeConfig.Engine.ExitCommandDelay` to the cleanup command to mimic Docker's delayed exec cleanup.
- The vendored [default configuration](https://github.com/containers/podman/blob/v5.6.0/vendor/github.com/containers/common/pkg/config/default.go) sets that value to `5 * 60` seconds; the [configuration template](https://github.com/containers/podman/blob/v5.6.0/vendor/github.com/containers/common/pkg/config/containers.conf) documents `exit_command_delay = 300`.
- Podman's [exec launcher](https://github.com/containers/podman/blob/v5.6.0/libpod/oci_conmon_exec_common.go) passes a positive delay as conmon's `--exit-delay`.
- Conmon v2.1.13 registers `do_exit_command` with `atexit` in [conmon.c](https://github.com/containers/conmon/blob/v2.1.13/src/conmon.c). In [ctr_exit.c](https://github.com/containers/conmon/blob/v2.1.13/src/ctr_exit.c#L136-L211), it forks a cleanup child: the parent waits, and the child sleeps for the configured delay before invoking Podman cleanup. Returning from the normal monitor loop does **not** bypass this exit handler.

The failed fork and exhausted scope therefore have a concrete explanation: enough short-lived remote exec commands accumulate two delayed-cleanup processes each before the five-minute window expires. A generic upgrade, memory increase or removal of `-i` is not established as the remedy.

## Differential checks

Twenty calls per variant, all successful, in a fresh control container:

| Caller | Conmon-scope tasks before → after |
| --- | --- |
| Mac client 5.8.7, `exec -i` | 1 → 41 |
| Mac client 5.8.7, `exec` without stdin | 41 → 81 |
| VM client 5.6.0 via its local remote-API socket, `exec -i` | 81 → 121 |

Thus neither stdin attachment nor a mismatched client version is necessary for the accumulation. These are bounded differential samples, not alternative full-suite success claims. Both diagnostic containers were stopped; their sleep processes exited 137 under explicit `podman stop`, not because another application assertion failed. Delayed cleanup processes can temporarily outlive container removal; the original failed probe's scope subsequently disappeared without a VM restart or forced process cleanup.

An independent read-only scout traced the normal exec monitor and found no matching proven upgrade fix. Its initial report did not account for the `atexit` delay. The parent correlated the observed argv/wait states with the exit handler and Podman configuration before reaching the above diagnosis. No claim of a newly discovered upstream bug or a confirmed fixed release is made.

## Reproduce only in a disposable fixture

Start an inert, scratch-labelled container named `os-sync-exec-probe` with the already-cached image, `--rm --pull=never --network none --entrypoint /bin/sleep`, and a finite lifetime. Do not run this against an application container. On the Mac, this is the core of the executed reproduction:

```python
import subprocess

for i in range(2000):
    p = subprocess.run(
        ['podman', 'exec', '-i', 'os-sync-exec-probe', '/bin/cat'],
        input='probe\n', text=True, capture_output=True, timeout=30,
    )
    if p.returncode != 0 or p.stdout != 'probe\n':
        print('FAIL', i + 1, p.returncode, repr(p.stdout), p.stderr)
        raise SystemExit(1)
```

The container must be stopped afterward; do not raise task limits or inject retries to make this diagnostic loop appear green. The exact call count depends on the runtime's scope limit, call rate and cleanup delay; 1071 is an observation on this machine, not a portable threshold.

## Next action and limits

The upstream-supported setting is `[engine] exit_command_delay`, but shortening it also shortens remote exec inspection/cleanup lifetime. It is a **server-side** setting, not a change to the Mac client alone. No value has been selected or tested here, and changing shared VM configuration requires owner approval. An upstream improvement could avoid keeping a process pair per delayed cleanup; no such fix/release was verified.

For the current prototype gate, run only the remaining unchanged `lifecycle.mjs` regression against a fresh disposable database. Earlier scan and filesystem evidence stays valid, and both failed combined commands remain recorded. This avoids carrying the preceding suites' delayed monitors into the same scope; it does not fix Podman or establish unlimited test throughput. The [isolated lifecycle run](scan-cycles-macos-lifecycle.txt) passed all **19 groups**, exit **0**, with all five source digests matching. Its scratch schema, files and copied sources were removed; the database container was stopped. Its deferred cleanup helpers can remain until the configured delay expires. The initial combined failures are not relabelled as successful runs.
