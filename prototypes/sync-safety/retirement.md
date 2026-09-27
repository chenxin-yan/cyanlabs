# THROWAWAY — bounded retirement of retained originals

Question: after a replica installation, can an old mutable original expire automatically while frozen pending/conflict captures and the installation receipt remain intact? This tests the owner-approved practical external-writer boundary, not universal preservation of every future write. It extends [the retained-inode installer](retained-install.ts) without changing that earlier probe.

**Owner decision after reviewing the results:** accept snapshot-based retirement with a configurable **7-day initial grace**, reset on an observed and durably captured content change. This is a chosen recovery window, not a proven safety threshold or measured optimum. Main's ADR-0004 is the canonical policy. The runnable fixture uses **10 injected clock units**, not a seven-day wait. The [Sync safety ticket](https://github.com/chenxin-yan/os/issues/26) remains open.

The later [nonempty-directory deletion probe](directory-delete.md) extracts the same snapshot initializer as `retain` and reuses this collector for two deleted leaves, gated by whole-operation completion. Its evidence includes rerunning this standalone harness on both hosts; it does not turn the original one-file experiment below into a complete multi-file protocol.

## Candidate eligibility and recovery

The [probe](retirement.mjs) wraps the existing installer, using one private directory per synthetic installation:

- A completed-installation receipt initializes retirement state. Missing completion, occupied publication or an unexpectedly missing original stops collection; age cannot infer successful installation.
- Each observed content change is copied to a content-addressed snapshot and flushed before its capture record is atomically published. The record contains a distinct capture identity and base hash; an earlier frozen candidate is not rewritten to contain newer bytes. Stat-before/after checks defer changes noticed during reading; these are not a universal coherent-snapshot primitive.
- Observed/captured changes restart grace. Unchanged scans do not. After grace, collection requires verified capture bytes and no explicit active-recovery pin on the original. The fixture's snapshots are separate from the mutable retained inode: pending/conflict snapshots remain even after that inode is unlinked.
- Persist `retiring` before unlink, re-read the original, then unlink and persist `retired`. A detected final-read change defers unlink. Restart rechecks a surviving original even if the journal already says `retiring`; absent originals are accepted only with the corresponding retirement state.
- Preserve the completed-installation receipt after unlink. Replay returns the prior outcome, never reruns displacement over a newer live file. Receipt replay does not require historical bytes still to exist.

The fixture has a single serialized collector; there is no concurrent-writer protocol for its JSON journal. Capture metadata and retirement state share one atomic fixture ledger to avoid partially committing their relationship. This is not the replica comparison baseline, a production outbox schema or a real hub submission. Pending/conflict classifications and recovery pins are synthetic inputs. Actual blob/metadata storage, cross-process serialization and linkage to hub outcomes still need integration.

## Results

Both hosts used **Node 24.20.0** and **Python 3.13.15** (only its standard-library `mmap` is used):

| Host | Result |
| --- | --- |
| Linux 6.18.36 | [18 passing scenario groups and 3 labelled limitations](retirement-linux.txt) |
| macOS 14.7.1 / Darwin 23.6.0 | [Same 18 groups and 3 limitations](retirement-macos.txt) |

Normal harness and JavaScript syntax checks exited **0** on both hosts. Test files, descriptors and shared writable mappings are real; clock values and interleavings are scripted. An mmap writer uses `trackfd=False` and closes its original descriptor before exercising collection. No actual editor application ran.

Coverage includes expiry boundaries; repeated scans; multiple late observed versions; frozen pending/conflict captures surviving original retirement; active recovery pins; five `SIGKILL` boundaries (snapshot bytes, capture record, retirement intent, unlink, completed retirement); changes after a crash; injected snapshot/journal `ENOSPC`; corrupt recorded snapshot; missing/incomplete/occupied installations; time before the last recorded content change; capture/final-read changes; and completion receipt replay after unlink and simulated history-byte expiry.

An added receipt-expiry regression first failed with `ENOENT`: receipt replay was incorrectly checking expired snapshot bytes. Separating outcome replay from pre-unlink snapshot verification fixed it; the final run passes. Other assertions were written alongside implementation. Two temporary Linux mutants each exited **1** at the intended assertion when the active-recovery pin or final-recheck guard was removed. The driver verified both failures and exited **0**; mutation files were removed.

### Limitations deliberately demonstrated — not preservation successes

1. Write through an old descriptor **after the final read but before unlink**: the save completes, but only the previous snapshot is retained.
2. Write through an old descriptor **after retirement**: the unlinked inode still accepts the write until its last handle closes; no discoverable snapshot contains that write.
3. Write through a shared mapping **after retirement**: previously captured mapped bytes remain safe, but a later mapped write is absent from the snapshot and disappears when the mapping closes.

These reproducible losses are the explicit accepted boundary, not evidence that the races are rare. A longer grace extends the recovery opportunity; it cannot prove no writer remains. A defect discarding a durably captured candidate, ignoring an active recovery pin or failing a required recheck remains a defect under the revised contract.

## Run

From the prototype worktree root, with Node 24 LTS and Python 3.13+ already available:

```sh
node --check prototypes/sync-safety/retirement.mjs
node prototypes/sync-safety/retirement.mjs
```

No packages, database or container are needed. The probe imports the existing digest helper from `hub-commit.mjs` without calling its Postgres code, and invokes `retained-install.ts` for the original installation. It creates and removes only its own `os-sync-PROTOTYPE-retirement-*` fixtures. All synthetic descriptors/mappings are closed before fixture cleanup.

The Mac run used SSH to copy these three scripts into `/tmp/os-sync-retirement-src.jHno4c`, using already-installed Node/Python. The copied source digests were checked against Linux. The temporary source directory was removed afterward. No native extension, signing/account setup, package installation or security setting was used or changed.

## Still unverified

- This retires one `held` original, not every transfer artifact or historical snapshot. The immutable capture store and receipt ledger are retained throughout the fixture; resolved-candidate/history GC is not implemented. No claim of bounded total Sync storage follows.
- One installation and fixed path, tiny byte strings, no adversarial writes to private internals. No multi-file collector, directory retirement, excluded-content reconciliation, symlink containment or full outbox/baseline integration.
- Logical time only: rollback before the last recorded content-change timestamp blocks, but arbitrary wall-clock jumps, reboot/suspend behavior, scheduler cadence, elapsed seven-day use and capacity costs are not verified. Production must choose conservative handling of uncertain time.
- `SIGKILL` is process-crash evidence, not power-loss durability. `ENOSPC` is injected; no actual disk was filled. No torn/corrupt journal recovery, writeback-I/O failure or exhaustive syscall fault matrix.
- These are scripted writers, not real editor compatibility or long-running application consistency tests. A scanner cannot establish every intermediate version or exclude a write after its final check.
- Existing helpers were unchanged; their full original suites, the Postgres probes, production stack gates and independent review were not rerun. This standalone JS/Python fixture has no configured lint/typecheck framework. Markdown link/whitespace and Git diff checks are the documentation checks, not runtime certification.
