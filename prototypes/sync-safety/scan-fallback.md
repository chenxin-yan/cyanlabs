# THROWAWAY — guarded scan admission and recovery

Question: can one frozen, healthy scan reconcile uncertain moves as conditional creations/removals without partially committing a batch, rebasing stale deletion intent or losing captured work? The owner [accepted this fallback without joined history](https://github.com/chenxin-yan/os/issues/26#issuecomment-5854479331). This experiment tests a bounded candidate protocol, not complete ordinary-folder Sync or a production batch schema.

## Candidate ordering

1. A **flat ASCII fixture** compares regular files to its persisted accepted baseline. Check the bound local root and configuration, reject unsupported/excluded entries, and require two matching inventories. These detect the exercised changes; they are not an atomic filesystem snapshot or proof that no writer raced.
2. Compute the whole scan's conditional removals, edits and creations against that original baseline. Do not match missing/new files by content or invent a rename. Destination entries get new identities; tombstones and old history retain the original ones. Count deletions before any request splitting; if the fixture threshold is exceeded, require approval bound to the exact baseline, candidates and plan.
3. Verify and flush every local candidate object, then atomically publish/flush a frozen outbox containing the original request and baseline. A surviving outbox prevents replacing an uncertain operation with a newer scan. New working-file saves remain separate from the frozen objects.
4. Repair the private hub's accepted tree before serving. Look up an existing receipt first and reject changed-input identity reuse. For a fresh request, recheck local health/configuration and the original local baseline, then verify/flush **all** candidate bytes into hub objects before metadata admission.
5. Evaluate all operations in a private tree copy using the existing directory preconditions. Publish that complete decision, revision and receipt in **one Postgres transaction**. Any operation conflict discards the proposed tree; its durable candidate objects and full request remain available. On a generation CAS retry, evaluate the original preconditions again, never silently refresh them.
6. Reuse the existing private whole-tree materializer and recovery gate. SQL acceptance and tree publication are not atomic. A postcommit publication failure is accepted-but-unavailable; repair must succeed before reporting the outcome.
7. Persist the recovered outcome locally, then apply that operation to the captured baseline using its **recorded accepted generation**, then persist settlement. Do not copy the latest hub tree into the local baseline or treat the accepted generation as coverage of unrelated remote edits. Missing baseline or changed root blocks local settlement even when a hub receipt is recoverable. Working files are not rewritten by this acknowledgement path.

The full-tree JSON and serialized object staging/publication are deliberately inherited from the tiny existing fixtures. No new SQL schema/function is added. `subtree-lifecycle.mjs` only gains an import-safe export of its existing `repair`; its standalone behavior remains covered by regression runs.

## What the fixture exercises

Two old files initially have identical bytes but different accepted entry IDs/content versions. External filesystem moves plus edits produce two new paths, including binary content, while an unrelated file remains. The fallback does not decide which old entry became which new entry.

- One accepted revision for all removals/creations, fresh destination identities and separate old history.
- Fresh-process SIGKILL at two local object captures, outbox publication, two hub object stages, SQL commit, three private-tree publication boundaries, lost response, outcome persistence, baseline persistence and settlement.
- Newer working saves after an interrupted request remain unchanged; retries keep the original objects and baseline.
- Competing edit of either removal source, collision at the final destination, CAS retries after conflicting/unrelated changes, and full transaction rollback.
- Injected local scan incompleteness/change; missing baseline/root, replaced root, symlink, excluded `.git`, changed configuration; root/exclusion/configuration changes after freezing also stop fresh admission.
- Whole-scan bulk-deletion approval and invalidation when candidates change before freezing.
- Transfer corruption and injected capacity failure, including failure staging the second candidate; postcommit materialization failure; corrupt frozen or committed objects.
- Baseline loss before/after commit, receipt replay after unrelated newer commits and simulated old-history byte expiry, changed-input request identity rejection.

## Run

Use the existing [scratch database setup](hub-commit.md#run). Do not run this alongside another suite sharing schema `probe`. With Node 24 LTS:

```sh
node --check prototypes/sync-safety/scan-fallback.mjs
node --check prototypes/sync-safety/subtree-lifecycle.mjs
node prototypes/sync-safety/scan-fallback.mjs
node prototypes/sync-safety/subtree-lifecycle.mjs
node prototypes/sync-safety/directory-safety.mjs
node prototypes/sync-safety/hub-commit.mjs
```

Only a scratch-labelled `os-sync-commit-prototype` container is accepted. The harness refuses an existing `probe` schema and removes its own schema and synthetic trees in `finally`. Application-worker SIGKILLs are expected; killing the harness itself can leave its owned scratch state. Mac runs use `SYNC_PROTOTYPE_CONTAINER_CLI=podman`, native Node/files and the pre-existing Linux Podman VM for Postgres, not a native Mac Postgres installation.

## Evidence limits

- **One batch per reset.** The fixed `scan` request ID and retained outbox deliberately prevent a second freeze even after settlement. This proves recovery/settlement of one captured batch, **not repeated-scan liveness or outbox retirement**. Newer working bytes are preserved, but their subsequent submission is not demonstrated.
- **Flat trusted fixture.** No general recursive scanner, watcher continuity, external-move identity resolver, dynamic exclusion language, root enrollment, Unicode normalization, arbitrary subtree segmentation, scale benchmark or hostile-filesystem containment guarantee. Baseline/config/request data are internally constructed, not a validated network API. Repeated inventories cannot prove a writer-free interval.
- **No replica pull.** The user has already made the local changes; this path only uploads and records their outcome. It does not install remote changes over a working replica. The existing separate installers do not become integrated into this fallback by import.
- **Serial publication, real SQL.** The CAS interleavings are deterministic, not parallel filesystem workers or a stress test. The hub owns its generated tree exclusively; recursive removal is restricted to that private materializer and owned test cleanup, never an ordinary replica operation.
- **Preserved, not collected.** All immutable objects/receipts remain retained except the explicit historical-byte-expiry scenario. No production GC, quota, conflict-resolution UI, captured-candidate lifetime or independent restore proof. Conflict request/outcome receipts are not a selected production conflict schema.
- **Process crash, not power loss.** Postgres runs on disposable memory-backed storage with synchronous commit/fsync enabled. File flushes and application SIGKILL do not establish host/controller failure durability, database-server crash behavior or actual disk exhaustion.

## Verification

The final Linux command exited **0** with **40 scan-fallback groups**, plus the existing **29 subtree lifecycle**, **18 directory metadata/filesystem** and **23 one-file hub** groups. The directory suite includes two explicitly labelled unsafe-algorithm counterexamples; these are not preservation successes, and final scope markers are not extra groups. [Linux output](scan-fallback-linux.txt) records Node **24.20.0**, Linux **6.18.36**, PostgreSQL **18.4**, `fsync=on` and `synchronous_commit=on`. Syntax checks for both changed JavaScript files exited **0**.

Three temporary Linux mutants each exited **1** at the intended assertion; the validating driver exited **0**:

- Refreshing deletion preconditions from the latest tree admitted a stale deletion instead of returning `changed-subtree`.
- Admitting metadata before candidate staging produced a revision/receipt at the first interrupted upload boundary, where none was permitted.
- Synthesizing baseline generation as old generation + 1 recorded 11 rather than the actual accepted 12 after an unrelated hub edit.

Assertions were written alongside the experiment, then mutation-checked, not a claimed prior red-green suite. Mutant files were removed. A fresh-context read-only reviewer found no defects within the bounded scope and explicitly called out the one-batch liveness limit; the parent verified that limit and documented it above. The reviewer did not run tests.

The [Mac command](scan-fallback-macos.txt) also exited **0** with the same **40 + 29 + 18 + 23** groups and both JavaScript syntax checks passing. Node **24.20.0** and files ran natively on Darwin **23.6.0**; PostgreSQL **18.4** ran in the existing Linux aarch64 Podman VM, with `fsync=on` and `synchronous_commit=on`. All ten transferred source digests matched. Both complete final commands succeeded without a runtime fix or rerun; the earlier Linux run had 37 groups before adding the three post-capture health guards' assertions. This is not a performance/capacity benchmark.

Both scratch schemas were absent after the suites; owned disposable containers were stopped, synthetic scan trees and the copied Mac source directory removed. The pre-existing VM was left unchanged. No actual Atlas, active editor, host configuration, package installation or provider account was touched. This run reused each host's already-cached Postgres image; the Mac image has its own architecture-specific digest recorded in the [earlier lifecycle evidence](lifecycle.md#macos-integration-and-container-cli-rerun).

Changed Markdown local-link/whitespace checks and both Git diff checks passed. No standalone TypeScript/lint/format configuration applies to these JavaScript fixtures. Full selected-stack gates, separate Notes/offline/editor suites, standalone retirement/native-directory suites and real power-loss/backup checks were not run; no claim about them follows from these regressions. The overall Sync ticket remains open for owner review and remaining protocol work.
