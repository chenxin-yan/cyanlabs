# THROWAWAY — joining one-file Sync lifecycle boundaries

Question: do the separately tested hub, local outbox, retained-original installer and retirement ordering still protect captured work when connected across process crashes? This narrows [Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26). It is not production Sync or an owner-approved complete protocol.

## Shape

Use the existing real-files/Postgres hub and the existing fixed `base` → `hub!` installer. The fixture first uploads a local `base` edit against hub `seed`, then receives `hub!`, captures later `edit`/`late` writes to the displaced original, and submits those as real hub conflicts. No substitute in-memory hub or simulated conflict outcome.

`retirement.mjs` exposes its existing install/sweep functions without running its standalone harness on import. No installer or hub algorithm is replaced. A new `lifecycle.mjs` supplies only the missing local coordination, using private synthetic directories and a single serialized worker at a time.

## Candidate coordination

- `outbox.json` freezes small UTF-8 candidate bytes together with operation identity, original expected revision, origin and eventual outcome. Atomic file replacement plus file/directory flushes publish the record. Unpublished temporary files are not acknowledged captures.
- `baseline.json` is separate. Receiving a hub outcome and applying it to the comparison baseline are distinct durable steps. Another proposal must wait for that local outcome application to finish, even if the hub outcome is already known. Neither step modifies the newer working file.
- Loss of the baseline does not destroy the outbox. Recover the original operation, but leave baseline reconstruction/new capture/pull for review. Existing root bindings must match.
- `pull.json` binds the original baseline and frozen incoming revision. A completed installer receipt alone does not release the lifecycle recovery dependency: the delivered baseline and local pull completion must also be recorded. An occupied destination remains stopped and pinned.
- Retained-original snapshots inherit the **pre-install revision**, not the newly delivered revision. Deterministic capture operation IDs make interrupted snapshot-to-outbox handoffs repeatable. The retirement snapshot and pull record preserve bytes and causality even before the outbox import finishes.
- Known installation completion replays as an outcome, never as another installation over a later working save. Historical baseline-byte expiry does not erase that outcome. Captured conflicts survive original unlink locally and on the real hub.

## Run

Requires the scratch Postgres container from [hub-commit.md](hub-commit.md#run), Node 24 LTS and Docker/Podman. Set `SYNC_PROTOTYPE_CONTAINER_CLI=podman` when using the Podman command; the default remains `docker`. Only these two commands are accepted. No packages or exposed ports. From the worktree root, with no other probe using the scratch schema:

```sh
node --check prototypes/sync-safety/lifecycle.mjs
node prototypes/sync-safety/lifecycle.mjs
```

The harness refuses a container without the scratch label and a pre-existing `probe` schema. It removes only its own schema and synthetic root on exit. Stop the scratch container when finished. SIGKILL checkpoints kill children, not the harness.

## Limits

One fixed text file, one successful incoming installation, synthetic writes, serialized coordinator/hub calls and injected clock (10 units). Internals are colocated with the synthetic file for fixture convenience, not an approved production layout. No directory traversal, inferred deletion, concurrent collector fencing, real editor, network transport, streaming/binary capture, production storage or history GC, actual full disk, wall-clock policy, or power-loss proof. Occupied/incomplete operations safe-stop; their cancellation/review workflow is not built.

Hub retries still reuse the existing `submit` helper and may restage expired historical bytes from the retained outbox. The claim is stable outcome/no new authoritative revision, not proof of bandwidth-efficient receipt lookup or complete byte reclamation. Retained capture files and all local operation records remain protected throughout the fixture.

The current ordinary-editor contract lives in main's ADR-0004; canonical documents on this historical prototype branch can be older. The existing [retirement limitation demonstrations](retirement.md) still apply. This slice does not try to turn those acknowledged uncaptured-write races into preservation successes.

## Verification

[Final captured output](lifecycle-linux.txt): **19 scenario groups** passed on Linux **6.18.36**, Node **24.20.0**, Postgres **18.4**. The final harness exited **0**, including the additional checks that an unfinished pull also fences new captures and a later working save uses the delivered revision after receipt replay.

The first run deliberately checked the outcome/baseline gap before fixing it: after `outcome-recorded`, another capture incorrectly returned `captured` instead of `pending-outcome`. An explicit local-settlement flag now spans both durable steps. The regression was observed red, then green; the remaining assertions were written alongside the probe.

Two temporary negative controls each exited **1** at the intended assertion, and their validating driver exited **0**:

| Mutation | Observed failure |
| --- | --- |
| Change the capture gate from `!e.settled` to `!e.outcome` | New capture admitted before local outcome application finishes |
| Change a held capture's expected revision from `plan.previous.revision` to `plan.remote.revision` | Expected old revision 2, got installed revision 3 |

The controls ran before the last assertion-only additions; protocol code was unchanged afterward. Mutants were removed. Linux regression commands also exited **0**: `node prototypes/sync-safety/hub-commit.mjs` (23 groups), `node prototypes/sync-safety/retained-install.ts` (5 groups), and `node prototypes/sync-safety/retirement.mjs` (18 groups, plus three separately labelled limitation demonstrations). Importing retirement produced no harness output. Syntax checks for both changed/new `.mjs` files passed; Markdown local-link/whitespace and Git diff checks passed. No configured application typecheck/lint/format gate applies to these standalone probes. Offline/Notes/directory suites and independent review were not rerun.

The owner subsequently accepted the bounded coordination direction; main's ADR-0004 records it, not a complete protocol. Full directory/exclusion integration remains open.

### macOS integration and container-CLI rerun

The [macOS output](lifecycle-macos.txt) contains **19 lifecycle groups and 23 hub regression groups**, both exit **0**, on macOS **14.7.1 / Darwin 23.6.0**, Node **24.20.0**, PostgreSQL **18.4**. Node and the hub/replica ordinary files run natively on the Mac; Postgres runs in its **existing Linux aarch64 Podman VM**, with temporary in-memory storage. This is not a native macOS Postgres or power-loss test. The cached image digest was `sha256:8ff36f3c66371cba71d20ceedccfc3de9669a68737607888c4ef0af93abe8e39`; no pull, machine initialization or configuration change was needed.

The only harness portability change is an explicit `SYNC_PROTOTYPE_CONTAINER_CLI=podman` selector, also used by the scratch-label check; it defaults to `docker` on Linux. The same source SHA-256 digests were verified across hosts. Linux reruns with the default selector passed the same **19 + 23** groups; its lifecycle output replaces the earlier captured log. No protocol logic changed for the Mac run. Temporary files/schema/container were cleaned after the follow-on [real-editor probe](editor-saves.md), which reuses this lifecycle rather than replacing it.
