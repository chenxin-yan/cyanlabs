# THROWAWAY — repeated scans and incoming-change handoff

Question: after the [one-batch guarded scan](scan-fallback.md) settles, can another scan safely capture newer work, while incoming changes and retained-original captures keep their own causality?

This extends that experiment, not the production Sync engine. All files are synthetic, every database is an isolated disposable instance, and workers are serialized. The intended check is successive operations with crash/restart, not a general scheduler, recursive reconciliation, concurrent publication or power-loss durability.

## Candidate protocol

- **Outgoing scans:** reuse the original scan capture/admission/settlement. A fresh operation ID is generated only when there is no active outbox. After accepted baseline settlement, durably archive the exact frozen request and receipt, then remove the active outbox pointer. An interrupted archive/removal retries the old operation; it does not allocate new intent or rebase old preconditions. Unresolved whole-batch conflicts remain active. Old standalone outcome/settlement marker files do not authorize retiring another request.
- **Incoming handoff:** an active outgoing operation fences pulls. A complete stable local inventory must match its per-entry baseline before planning a pull. Look at the remote entry, not just the hub generation: a successful outgoing batch can have a current receipt position and still leave unrelated remote changes undelivered.
- **Pinned incoming operation:** store the exact pre-install baseline, remote entry/version, staged verified bytes and operation identity. Reuse the retained-inode installer, now importable with a target path and expected UTF-8 strings instead of only the fixed original fixture. Flush both source and destination directories after cross-directory displacement/publication. Use the existing retirement journal as durable installation evidence before recording the delivered entry in the baseline.
- **Outgoing/incoming separation:** while an incoming operation is active, fresh scanning and original retirement are fenced. Installation completion does not replace newer working bytes. A durable installation receipt allows acknowledgement recovery without repeating displacement, even after an in-place or atomic replacement save. Update only the delivered entry; the snapshot position is not asserted to be a full-tree delivery cursor.
- **Cancellation and staging lifetime:** detected local divergence before displacement archives the abandoned pull before releasing its pointer, so the next scan can capture the new bytes instead of remaining permanently pinned. Cancellation replay cannot install the abandoned plan even if the bytes return to baseline. After successful delivery and a durable archived receipt, remove the staging hardlink before releasing the active pointer; otherwise a prior pull's staging alias can keep a later original alive after retirement.
- **Completion time:** pass each worker's injected clock into installation. Before releasing recovery, persist the final local completion time in the retirement journal and then in the pull record. A crash between these writes can conservatively extend grace; a durable completed time is never reset on replay. A backward clock before completion stops release. New installations therefore receive a full grace even after earlier collector time has advanced.
- **Retained originals:** reuse the existing snapshot/grace retirement algorithm. A changed original produces a stable request tied to the *pre-install* content version, not the delivered version. Save that exact request before hub submission; preserve its request/outcome and captured bytes through replay and original unlink. This collector never advances the live comparison baseline.

## Scope and deliberate ceilings

The new wrapper still has a flat ASCII scan, trusted internally constructed metadata and one serialized publisher. The incoming fixture handles successive UTF-8 content updates to one existing, stationary entry (`other`); it does not handle incoming creation, deletion, moves, recursive trees, binary incoming data or per-path scheduling. Outgoing captures retain the earlier binary-byte support. These limits are asserted or documented, not presented as supported user workflows.

A conflicted outgoing batch stops the whole tiny replica. That is not the accepted production promise that unrelated paths continue syncing. An occupied destination after displacement stays pinned for review; no conflict-resolution UI or automatic replan is implemented. There is no real watcher, network protocol, background timer or full feed cursor. The harness invokes serialized worker actions explicitly.

Immutable request/receipt archives and candidate snapshots are retained indefinitely; this is not a metadata or candidate-GC protocol. Retained-original grace uses **10 injected clock units**, not an elapsed seven-day trial. Snapshot-based retirement retains its previously documented last-read/unlink limitation. Extra captures and staging directories left before an active pointer is published are not reclaimed by this experiment.

Matching inventory samples are not a writer-free proof. Path-based Node calls do not establish hostile-filesystem containment. This does not supersede the descriptor-relative native directory probes. Actual Atlas, active editors, configuration changes and package installation remain excluded.

## Run

Use the existing [scratch database setup](hub-commit.md#run). Run database suites serially because they own the same `probe` schema:

```sh
node prototypes/sync-safety/scan-cycles.mjs
node prototypes/sync-safety/scan-fallback.mjs
node prototypes/sync-safety/lifecycle.mjs
node prototypes/sync-safety/retained-install.ts
node prototypes/sync-safety/retirement.mjs
```

Mac runs use native Node/files and `SYNC_PROTOTYPE_CONTAINER_CLI=podman` with Postgres inside the pre-existing Linux Podman VM. No native Mac database installation is required.

## Verification

The first Linux run exited **1** at the intended new assertion: detected divergence left `pinned-pull` where a subsequent scan needed to capture a conflict. Cancellation-before-displacement was then added. Initial standalone installer/retirement regressions exited **0**.

Independent source review found a second real defect: using a constant installation clock could retire later originals without their grace. The wrapper now records each completion's supplied clock, including delayed completion and rollback checks. Reviewer follow-up approved the source-level correction with no further findings. The reviewer did not run tests.

The final [Linux command](scan-cycles-linux.txt) exited **0**: **39** new cycle groups, **40** prior scan-fallback groups, **19** one-file lifecycle groups, **5** retained-installer groups, and **18** retirement preservation groups. The retirement suite also reproduced **three separately labelled `LIMIT` cases** of accepted uncaptured descriptor/mapping writes lost after unlink; these are not preservation successes. Final scope markers are not additional tests. All three changed JavaScript/TypeScript files passed `node --check`. Environment: Node **24.20.0**, Linux **6.18.36**, PostgreSQL **18.4**, `fsync=on`, `synchronous_commit=on`; the disposable database used memory-backed storage.

Three temporary Linux mutants exited **1** at the intended assertions; their validating driver exited **0**:

- Treating a current receipt generation as full coverage returned `unchanged` for an undelivered entry instead of installing it.
- Rebasing a retained original used content version 1 instead of its original 0.
- Keeping the staging hardlink failed the completed-pull alias-release assertion. The unchanged source separately verifies zero remaining links after a later original retires.

The initial cancellation assertion was observed failing before its correction. Timing checks were added after source review; they were not first observed failing against the old code. No complete test-first claim is made. Mutant files and the Linux scratch schema were removed; its disposable container was stopped.

Mac SSH initially refused connections before any Mac mutation. The owner restored existing access. The [first Mac run](scan-cycles-macos-interrupted.txt) matched all twelve source digests and passed all **39 new groups**, then stopped partway through the scan-fallback regression: Podman **5.8.7** `exec` returned **125** with a conmon JSON parse error. The cleanup SQL command also failed, leaving the owned schema and 38 synthetic directories. A subsequent diagnostic `exec` succeeded; the underlying cause is unconfirmed, not attributed to application logic. The failed log was preserved, the labelled disposable container stopped, and only that run's identified synthetic directories removed. The [one unchanged rerun](scan-cycles-macos.txt), again with all twelve source digests matching, passed all **39 new groups** and all **40 scan-fallback groups**, then hit the same Podman/conmon `exec` failure during the lifecycle regression. Both Mac commands exited **1**, not success. Embedded NULs in the two diagnostic logs are escaped as `\u0000` for readable text diffs. Reruns stopped. The second run's scratch schema and trees were absent after cleanup; its labelled container was stopped, and the copied source directory removed. No automatic retry shim, package update or host/VM configuration change was added.

Subsequent [runtime diagnosis](podman-exec.md) reproduced the failure without Node or Postgres: the remote API's 300-second delayed cleanup accumulated two processes per completed exec and exhausted the conmon scope's 2,142-task limit. It was not an application assertion, nor proof that client/server version skew caused the failure. No Sync semantics, retry shim or runtime configuration was changed.

The [separate database-free Mac command](scan-cycles-macos-filesystem.txt) matched all three source digests and exited **0**: all **5** original installer groups and **18** retirement preservation groups passed, with the same **three `LIMIT` cases** distinguished from successes. Its copied sources were removed.

Changed-file syntax, Markdown local links and Git whitespace checks passed. No production-stack build/typecheck or Notes/offline/feed/native-directory suites were run. The remaining [Mac lifecycle regression](scan-cycles-macos-lifecycle.txt) was then run **alone against a fresh disposable database**: all **19 groups passed**, exit **0**, with all five transferred source digests matching. Its schema, synthetic trees and copied sources were removed and the container stopped. Podman's deferred cleanup helpers may outlive container removal until their configured delay expires.

All selected suites have now passed on both hosts, with Mac evidence collected across separate commands—not one successful combined command. The two combined failures remain evidence of the runtime throughput limit. The prototype is a checkpoint, not a complete-protocol verdict; the overall ticket remains open.
