# THROWAWAY — real subtree admission, delivery and descendant conflicts

Question: do the separately checked hub subtree rules and replica deletion/retirement ordering still hold when actual durable candidate bytes, Postgres receipts and fresh-process delivery recovery are connected?

[This integration](subtree-lifecycle.mjs) joins [directory metadata admission](directory-safety.md), [hub blob staging](hub-commit.md) and [nonempty replica deletion](directory-delete.md). It is one known-ID subtree, two included leaves and one unrelated file, with serialized workers. **It is not a complete Sync implementation or an owner-approved production protocol.**

## What is real, and what is still seeded

- The hub uses ordinary content-addressed files and the existing `directory-state.sql` Postgres transaction. A candidate's verified bytes are flushed before its metadata can commit. The transaction atomically stores the next tree/history entry or a conflict outcome, plus the original request/receipt. It checks original preconditions after generation contention and returns existing receipts on identical retries.
- The fixture starts from a durably seeded tree snapshot at generation **10**, with descendant content versions **2** and **4**. It does not simulate ten historical user commits. Entry IDs and local inode bindings are explicitly known from fixture creation; matching bytes are a check, not identity inference.
- A frozen folder request contains the reviewed subtree/ancestry. A real descendant edit or creation makes that request conflict; an unrelated edit can advance the hub generation without invalidating it. Delivery records the **actual accepted generation**, not `old baseline + 1` or whatever head is latest at retry.
- The replica's comparison checkpoint covers the **Project subtree**, not every file in Atlas. The unrelated local file stays untouched and can lag the hub; this probe never declares that whole replica up to date.
- `directory-delete.py` now requires an explicit admitted-delivery record, freezes its operation/generation into the local intent and carries each leaf's logical entry ID/original **content version** into captured candidates. Its standalone harness supplies an explicit stand-in admission; this harness supplies a real accepted SQL outcome. Missing admission cannot start displacement.
- Durable snapshots enter a separate frozen outbox. Their SQL edit requests keep operation + leaf + capture identity and original content version, not the delivered subtree generation. Already deleted identities produce actual **`entry-deleted` conflicts**; neither late edits nor receipt replay resurrect the folder.
- Candidate outcomes/settlement are recorded separately from frozen requests. An uncertain first outcome and a newer captured save remain distinct proposals. Conflict settlement never advances a lost or existing delivered baseline. Both the hub and replica retain the candidate bytes after original retirement.

Here, conflict records are the metadata prototype's durable request/outcome receipts, not the one-file hub's separate resolution table. **Manual conflict listing/resolution semantics, resolution retention and a production conflict schema are not implemented by this slice.** This is actual SQL conflict admission, not a simulated network result, but not the complete conflict lifecycle.

## Hub publication and replica application are different

The hub's ordinary tree is private to its single logical writer, not independently editor-writable. Before serving or submitting, the adapter repairs it from the committed tree and verifies current object hashes. It builds a tiny full staged image, flushes it, displaces the previous generated tree, then publishes and flushes the new image. Restart rebuilds the committed generation before acknowledging. A crash can leave the ordinary tree absent or behind SQL: these are **two namespace renames, not an atomic filesystem/SQL transaction**.

Only generated, private **hub** images and test fixtures use recursive removal. The replica still retains each original and uses **only `rmdir`** for directories. A late local `.git` can block replica delivery after a valid hub commit; the accepted authority outcome remains real, but local completion stays false, the baseline stays old and retained originals remain pinned. No rollback of the accepted hub revision, implicit Git repair or excluded-content deletion follows.

The adapter's pre-serve repair is a candidate recovery gate, not a deployed multi-process fencing or access-control system. Direct readers bypassing that gate would see transient partial/old availability. No other Module or user editor participates in the hub fixture.

## Run

Use the already-cached scratch PostgreSQL image and isolated container described in [the hub instructions](hub-commit.md#run). No package installation, host mounts or exposed ports are required. With existing Node 24 and Python 3.13:

```sh
node prototypes/sync-safety/subtree-lifecycle.mjs
```

On the existing Mac Podman setup, use `SYNC_PROTOTYPE_CONTAINER_CLI=podman`. Python workers use the same Node executable as their parent. The harness verifies the scratch-container label, owns only its freshly created `probe` schema and synthetic `os-sync-PROTOTYPE-subtree-*` / `os-sync-PROTOTYPE-tree-delete-*` trees, and removes those resources at exit. Do not point it at actual Atlas or production state.

Only minimal existing seams changed: the directory admission module is import-safe and uses the configured Docker/Podman CLI; the hub's existing durable object writer is exported as `store`; the local deletion coordinator accepts explicit delivery generation and per-entry content-version bindings. Their existing harnesses are regression gates, not replaced implementations.

## Checks

- Actual accepted folder deletion, binary descendant captures, two independent durable SQL conflicts, original retirement, deduplicated retry and unchanged accepted tombstones.
- Competing descendant edit/create rejects the frozen folder request before local mutation; unrelated hub changes allow the original request and preserve unrelated local bytes.
- Eleven apply boundaries: before SQL, after commit, staged/displaced/published hub image, returned response, local admission/delivery records, and three replica crash windows.
- Lost deletion acknowledgement after a newer unrelated head and simulated expiry of deleted historical blobs still returns the original receipt/generation.
- Five candidate crash windows: precommit bytes, committed-but-unacknowledged conflict, response, local outcome and settlement. A committed conflict already has its durable candidate object at the crash boundary, before retry can repair anything.
- Lost replica baseline does not prevent recovering a surviving request's outcome and never permits baseline reconstruction. Changed-input reuse of a candidate ID fails without replacing the original conflict.
- Late `.git` blocks partial local delivery and cleanup despite the already accepted hub operation.
- Injected transfer capacity, corrupt transfer and transactional SQL failure produce no committed outcome; postcommit publication failure remains accepted-but-unavailable until recovery. Corrupt current committed bytes fence publication/acknowledgement until explicitly restored in the fixture.

## Recorded results

[Linux output](subtree-lifecycle-linux.txt) and [macOS output](subtree-lifecycle-macos.txt) retain the successful harness sections in this order:

| Harness | Groups on each host | Exit |
| --- | --- | --- |
| New subtree lifecycle | 29 | 0 |
| One-file hub | 23 | 0 |
| Directory metadata | 18 (including two labelled counterexamples) | 0 |
| Standalone nonempty deletion | 32 | 0 |
| One-file lifecycle | 19 | 0 |

The five final scope markers are not extra scenarios. The metadata counterexamples reproduce unsafe ordinary rename/recursive removal; they are not preservation successes. Assertions were written alongside implementation, not first observed failing before it. Four temporary Linux mutants each failed the intended assertion, exit **1**: using a subtree generation as a content version, synthesizing delivery as baseline + 1, admitting edits to deleted identities, and moving candidate staging after SQL commit. The validating driver exited **0**; mutant sources were removed.

Both hosts used Node **24.20.0**, Python **3.13.15**, and PostgreSQL **18.4** with `fsync=on` and `synchronous_commit=on`. Files ran natively on Linux **6.18.36** and macOS **Darwin 23.6.0**. Mac PostgreSQL ran inside the existing Linux aarch64 Podman VM, **not native macOS PostgreSQL**. Only cached images were used, with no pulls, host mounts or exposed ports. Database storage was temporary memory-backed storage: this checks process-level ordering/recovery, not survival of host/power loss.

All ten transferred source files matched across hosts. Changed runtime SHA-256 values:

| Source | SHA-256 |
| --- | --- |
| `subtree-lifecycle.mjs` | `60a130694a09a636be6afce8c12f00cc4c1ba9b1287f156497f6b8e1325f9247` |
| `hub-commit.mjs` | `fae523c3e8e187ffb891f4dbe836c8c7794c691d8d3e506a30d553994478e3db` |
| `directory-safety.mjs` | `541c41425d6f89b97bf93b43775235f3066fb2c2fa9e4944c677c6b491da2c5d` |
| `directory-delete.py` | `822fd0e055cb928e439445b07161da854932e4813f137ae1426cb15a79bf9f83` |

JS/Python syntax checks passed on both hosts; Markdown local-link/whitespace and Git diff checks passed. Scratch schemas, test trees, mutants and Mac source copy were removed; both scratch containers were stopped. Existing Podman VM state was left unchanged. Notes/offline recovery, editor, standalone retirement/native-directory suites, independent review and full selected-stack gates were not rerun in this slice.

### macOS infrastructure interruption

The first Mac command completed the new integration and one-file hub, then failed during the directory regression with Podman exit **125**: `container create failed (no logs from conmon)` / `readObjectStart: expect { or n, but found \\0`. A bare `podman exec ... psql` outside the probe reproduced the failure. The error is confirmed at the container-exec layer; its underlying cause was **not diagnosed**.

Stopping/recreating only the owned disposable container made a bare `SELECT 1` succeed. The interrupted directory regression, deletion and lifecycle suites then passed unchanged, exit **0**. The Mac artifact combines the successful first two harness sections with these clean-container reruns; it is not presented as an uninterrupted successful first command. The failed harness's leftover synthetic directory was removed explicitly. No application retry patch, package change or VM restart was introduced. Recurrence warrants Podman/conmon diagnosis rather than silently adding Sync workarounds.

## Remaining boundary

Private, trusted fixture inputs; one explicit subtree and serialized hub/replica workers. No ordinary-filesystem identity inference, general paths/Unicode, arbitrary or large trees, live Git relocation, hostile private-state access, multiwriter fencing, admission/authentication API or production schema/runtime is established. Initial enrollment is seeded, not a crash-tested enrollment protocol. The materializer stages whole tiny trees; bounded incremental publication/storage remains future work.

This does not close reset/resnapshot, full-tree reconciliation, bulk-deletion approval, configurable exclusion changes, manual resolution, Notes feed integration, history/candidate GC, workload/capacity, backup/restore or power-loss gates. Immutable objects and receipts are retained except for the explicit deleted-history expiry case. Existing accepted uncaptured external-writer limitations still apply; these passing preservation cases do not promise recovery of never-captured bytes.
