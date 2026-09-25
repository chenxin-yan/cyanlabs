# THROWAWAY — offline recovery decisions after byte expiry

Question: when a desktop returns after historical content expires, or its comparison baseline disappears, can reconciliation preserve local work without silently resurrecting hub deletions or inventing deletions? This is one bounded slice of [Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26), not a selected replica protocol.

## Owner-accepted direction, incomplete protocol

The owner accepted indefinite metadata/receipt retention, the separate pending outbox and review after baseline loss as the direction for the remaining Sync prototype. The main worktree's ADR-0004 records that partial decision. This does not select or verify a complete replica protocol and does not close the ticket.

- **Retain causality separately from bytes.** Keep revision/tombstone metadata and operation receipts independently of historical-content retention. This candidate has no time-based expiry for either metadata class and no maximum offline interval. This is an explicit unbounded metadata cost, not a demonstrated storage budget. Finite retention would require a separate fenced identity/reset protocol; none is implemented here. Expired content never turns a known deletion into never-seen absence.
- **Keep the comparison baseline and pending outbox separate.** The baseline records the last known revision and digest, not a required copy of historical bytes. Before submission, freeze the proposal's identity, expected revision and bytes/deletion intent in an outbox outside the working tree. A subsequent editor save must not rewrite that proposal. Losing the baseline does not discard a surviving outbox. This fixture has one pending request, not a production queue.
- **Resolve uncertain requests before deriving new ones.** A surviving outbox identifies the original operation; query its receipt or retry that same proposal against the same hub. An accepted old receipt does not mean the hub still has that version or that the current working file can be overwritten. Newer local bytes remain untouched. Reusing an identity with a new proposal remains invalid under the existing hub experiment.
- **With a trusted baseline:** unchanged local bytes require no upload; changed local bytes or a healthy observed deletion retain their original expected revision. A newer hub state therefore yields a preserved conflict, not an implicit rebase. Matching local/current hub bytes need no new mutation. These are classification results, not permission to advance bookkeeping without a safe installation/revalidation protocol.
- **Without a baseline:** first recover any surviving outbox, then inventory/review. Do not infer upload, deletion or a new baseline from path existence, absence, equal bytes or the age of the replica. The fixture leaves every local file in place and performs no reset installation. An explicit recovery proposal uses a newly reviewed hub revision and a new operation identity; a race after review still conflicts.
- **Unhealthy observations stop reconciliation.** Missing/replaced roots, incomplete scans, a different hub identity or a regressive hub revision are not empty directories. Corrupt JSON stops rather than becoming missing state. Production state validation, root identity and hub lineage mechanisms remain unspecified by this fixture.

An expired common base can no longer be shown or reconstructed for review, but its revision/digest can still establish that a submitted proposal is stale. Never fabricate missing base bytes. An unresolved candidate's own bytes remain retained even when its base is gone.

## Concrete evidence

[The runnable probe](offline-recovery.mjs) reuses the existing [one-file hub](hub-commit.md), its actual Postgres transaction/receipts and ordinary-file content objects. Every reconciliation reads its on-disk baseline and outbox in a fresh Node process. Scripted local saves are quiescent; the experiment does not run an editor or install a remote version into its working directory.

The cases cover:

1. Old unchanged A returning after accepted deletion and removal of historical A: no upload or local destruction; a future pull remains gated on the unresolved installer.
2. Changed local C against that deletion: original expected revision produces one retry-stable conflict with C retained, without requiring A's expired bytes.
3. Offline local deletion against newer accepted B: preserve B and the competing deletion intent. Against an unchanged base, a healthy deletion can commit conditionally.
4. Frozen unsubmitted proposal surviving a new process; baseline loss with a surviving outbox C and a later working save D preserves both.
5. Lost acknowledgement followed by a hub deletion and byte expiry: receipt/retry returns the old accepted revision without resurrection; newer local C is not substituted into the old request.
6. Baseline loss with old, edited, matching or absent local content: review only, whether the hub contains a tombstone or current bytes.
7. Root/scan/hub identity failures, regressive revisions and malformed JSON: halt, not deletion inference.
8. Hub changes after capture or after explicit recovery review: stale proposals conflict rather than acquiring fresh preconditions silently.
9. Matching local/hub bytes with a trusted baseline: no duplicate mutation.
10. A destructive **scratch-only negative control** deletes a receipt, then retries: the previously accepted request now returns a conflict. This demonstrates that arbitrary receipt pruning breaks stable outcomes; it is not a suggested retention algorithm.

## Run

Start the isolated, labelled Postgres container using [the existing scratch instructions](hub-commit.md#run). No new dependencies, network listener, host volume, native registration, Mac access or real Atlas files are needed. From this worktree:

```sh
node --check prototypes/sync-safety/offline-recovery.mjs
node prototypes/sync-safety/offline-recovery.mjs
```

Use Node 24 LTS. The probe refuses an existing `probe` schema and a container without the scratch label. Its `finally` block removes only its own schema and `os-sync-PROTOTYPE-offline-*` directory. Do not run it concurrently with the hub or Notes suites, which share that schema. Stop/remove the scratch container afterward using the existing instructions. `--plan` is an internal synthetic harness entry point, not a supported user-facing CLI.

## Deliberate limits

- **Not automatic state-lost recovery.** Review classification and conditional proposals are tested; a safe full-tree reset, pending inventory, resumable review UI, clearing the outbox, installing content and advancing the baseline are not implemented. Neither an unresolved candidate nor newer working bytes is removed by the probe.
- **Not data recovery from erased storage.** Losing the comparison baseline is tested separately from retaining the outbox. If baseline and outbox are both erased, surviving working files enter review, but erased, never-uploaded bytes or deletion intent cannot be recovered from nothing. Corruption/disk loss still needs backups. Unknown historical requests are not guessed or automatically reissued with new identities.
- **Not native safety.** No automatic pull, concurrent editor capture, retained-descriptor reclamation, directory operation, exclusion, symlink containment or macOS check runs. A read/hash observation is not atomic against an editor. The synthetic identity uses a hub string and device/inode pair; inode reuse, mount replacement, restored hub lineage and real identity enrollment remain unverified.
- **Not a GC implementation.** Explicit fixture deletion simulates expired historical bytes while metadata survives. No wall clock, retention-setting change, pin race or metadata compaction is tested. The existing retry helper restages frozen request bytes before consulting its receipt; this can reintroduce an expired historical object but cannot change accepted state. A production receipt-first path must still verify the request binding.
- **Not a queue or multi-file model.** One fixed file and one outbox request; no folder/subtree bulk-deletion guard, rename identity or same-path replacement identity. Base revision and hub position still coincide in this one-entry substrate.
- **Not crash/power-loss certification.** Files are flushed and processes reread the journal, but no new SIGKILL boundaries, database crash, power loss or torn-write test is added. Postgres uses temporary memory-backed storage. Trusted synthetic records have no production schema validation or authentication boundary.

## Recorded verification

[Captured output](offline-recovery-results.txt): Node **24.20.0**, PostgreSQL **18.4**, Linux **6.18.36**. Both commands in **Run** exited **0**; the final normal suite passed **14 scenario groups**, including the receipt-pruning counterexample. No existing helper or SQL function was changed.

Assertions were written alongside the experiment, then sensitivity-checked, not developed as a prior red-green suite. Two temporary mutated copies each exited **1** at the intended assertion: replacing the original base with the current hub revision changed a stale proposal's precondition; treating a missing baseline as permission to propose an upload bypassed review. Temporary copies were removed. The mutation driver exited **0** after checking those failures. No alternate protocol or mutation switch is retained.

Syntax, Markdown local-link/whitespace and Git diff checks passed. The isolated schema/files and container were removed after verification. This standalone JS/SQL experiment has no TypeScript/lint/format configuration; full-stack gates, the unchanged standalone hub/Notes suites, native checks and independent review were not run for this slice. Its actual hub calls execute the existing conditional SQL and file-staging implementation throughout.

ADR-0004 is updated in the main worktree with the owner-accepted direction, not a completed-protocol claim. The overarching safety ticket remains open.
