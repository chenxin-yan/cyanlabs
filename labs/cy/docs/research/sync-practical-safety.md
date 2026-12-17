# A practical safety contract for the self-built Sync engine

**Owner-accepted direction, not a verified implementation.** The owner approved the recommendation to build an ordinary-folder, hub-authoritative engine with strict handling of committed/captured work and an explicit uncaptured-external-write limitation. [ADR-0004's ordinary-editor safety boundary](../adr/0004-sync-semantics.md#ordinary-editor-safety-boundary) is the canonical contract; this note records the evaluation behind it.

[ADR-0004](../adr/0004-sync-semantics.md) remains authoritative. The [Sync safety prototype](https://github.com/chenxin-yan/os/issues/26) has since selected a protocol with conditions, recorded in ADR-0004. This recommendation does not reopen hosting or imply that infrastructure is free merely because the software is open source.

## Fit to the use case

Atlas is one owner's ordinary documents, notes and supporting assets on macOS/Linux, with offline editing and a web Surface on the phone. It is not a collaborative database or a general-purpose filesystem. Multiple computers and agents can still write concurrently; being single-user is no reason to remove conditional writes or conflicts. OS-controlled agents and Notes should continue through the existing Sync API/CLI contract.

The useful target is automatic convergence of stable files, explicit conflicts, durable accepted changes, recoverable deletion and ordinary files when Sync is stopped. Universal preservation of arbitrary writes through old descriptors or writable mappings is a substantially different target. With an ordinary writable directory and finite cleanup, no protocol meeting that universal target has been established here. Investigating filesystem mediation was a response to that target, not an inherent requirement of building a sync engine.

## Evidence from existing engines — references, not replacements

- [Syncthing's documentation](https://docs.syncthing.net/users/syncing.html) describes watchers plus periodic scans, verified incoming content and temporary-file installation. It warns that watchers miss changes. Staging prevents partial incoming files; it does not alone protect outgoing bytes against a concurrent writer.
- Its [versioning documentation](https://docs.syncthing.net/users/versioning.html) says versioning is off by default and archives incoming remote replacements/deletions, not every local edit. Its [FAQ](https://docs.syncthing.net/users/faq.html) distinguishes sync from backup. Do not infer an audit log of every saved version from the existence of version history.
- [Unison v2.54.0's implementation](https://github.com/bcpierce00/unison/blob/v2.54.0/src/files.ml#L355-L388) explicitly acknowledges an unavoidable race between checking the destination and renaming. Its [manual](https://github.com/bcpierce00/unison/blob/v2.54.0/doc/unison-manual.tex#L1088-L1093) uses broader safe-editing language, qualified by this source evidence.
- The [version-specific engine comparison](https://github.com/chenxin-yan/os/blob/90be1ac084e0ddbe6265a450162e3c6c82ba7a62/prototypes/sync-safety/established-engines.md) records the inspected Syncthing/Unison publication and cleanup paths. These are source traces, not measured real-world failure rates or end-to-end reproductions in those products.

Borrow staging, verification, scanning, rechecks and conservative conflict handling. Do not copy peer-to-peer authority, timestamp-based conflict winners, optional/no history, or expiring unresolved candidates into our different contract. No evidence here supports calling the remaining races rare or assigning them a probability.

## Where to stay strict

| Boundary                | Recommendation                                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hub acknowledgement     | Acknowledged bytes, revision and retry outcome survive the promised crash model. Never acknowledge incomplete publication/recovery as complete.              |
| Concurrent proposals    | Check original expected revisions; stale writes/resolutions conflict. No last-writer-wins by clock.                                                          |
| Captured local work     | Once candidate bytes and their operation record are durably staged, retain them until accepted or explicitly resolved. A watcher event alone is not capture. |
| Known local divergence  | Do not knowingly install over dirty, pending or conflicted work; defer or preserve and surface the conflict.                                                 |
| Deletion and identity   | Root-health/full-scan checks, reviewed subtree preconditions, bulk-delete protection and no guessed rename identity remain.                                  |
| Local excluded contents | `.git` stays local and preserved. Do not recursively remove live directories on the strength of an earlier scan. Stop unsupported folder operations.         |
| Storage and history     | Keep the existing history and pinned-candidate rules. Capacity errors stop affected work rather than silently deleting protected content.                    |
| Recovery                | Interrupted operations are journalled/recoverable; lost baseline state is review-only. Independently back up and test restores.                              |

## Accepted relaxation

The owner accepted the uncaptured-external-write limitation now defined in ADR-0004, including late descriptor/mapping writes and the distinction between finite retention and proven writer lifetime.

This concession can affect a **completed external-editor save**, not merely unsaved keystrokes. For example, an editor can keep writing to an old file object after its pathname has been replaced. A history snapshot made before that write does not contain it; deleting the retired object can make it unrecoverable. Backup also cannot recover bytes it never captured.

That boundary is not permission to skip rechecks or tolerate avoidable, reproduced losses in ordinary supported save sequences. Keep improving protections within ordinary-file constraints. Open editors remain supported; a recent-activity delay is a scheduling heuristic, not an exclusion lock. Do not require every application to be closed for routine sync. Conversely, do not promise application-consistent snapshots of live databases, VM images or multi-file application transactions.

## Recommended v1 shape

1. Keep the existing one-hub revision authority, full offline replicas, separate baseline/outbox, explicit conflicts and Notes feed. No new authority or peer-to-peer protocol.
2. Use watchers as hints, with complete reconciliation scans. Stage reasonably stable captures; retry observed changes. Hashes identify bytes, not file identities or causal ordering.
3. Upload frozen proposals against the original base revision. On divergence, keep both candidates and require review; unrelated paths continue.
4. Stage and verify downloads, then revalidate local state immediately before applying them. Reuse the bounded retained-original/no-clobber experiment as a candidate safeguard, not as a certified installer. Retaining the actual displaced file can preserve later descriptor writes that a copied snapshot misses. Directory operations still need their own safe-stop/recovery behavior.
5. Use the separately owner-approved snapshot-based retirement policy in ADR-0004. Neither a quiet timer nor an open-file listing proves that future writes are impossible; revision history is not an inode-lifetime proof. Pending/conflict snapshots remain protected after their mutable originals retire.
6. Start with streamed whole-file transfers and per-path scheduling. Defer block-delta protocols, CRDTs, automatic text merge and filesystem mounts until a demonstrated need justifies them. Atomic multi-file application snapshots are not implied.

## Remaining verification

The owner approved the boundary and subsequently the retirement policy, recorded in ADR-0004 after the bounded retirement probe. This acceptance does not complete the protocol or waive durability, folder/exclusion safety or Mac/Linux runtime tests.

The retirement probe checks frozen captures, active recovery pins, completion receipts, injected storage failures, process crashes and late descriptor/mapping writes on both platforms. It separately demonstrates accepted uncaptured-write limitations rather than counting them as preservation successes. Remaining evidence includes real editor save sequences, multi-file/directory integration, real capacity/workload behavior and independent restore; the injected clock is not an elapsed retention trial.

Before live adoption, run on a disposable copied library, verify independent restore and keep rollback available. [Backup & recovery](https://github.com/chenxin-yan/os/issues/21) owns the accepted 24-hour recovery targets and independent destination; those targets are requirements, not evidence that backups exist.

## Verification scope

The initial evaluation was documentation/source research: a bounded researcher checked primary Syncthing documentation and pinned engine sources; parent review re-fetched the syncing/versioning pages and Unison's race-bearing code. The subsequent retirement probe supplies separate bounded runtime evidence recorded on the Sync safety ticket. No package, signing, mount, account or security changes. The owner accepted the narrowed boundary and retirement policy after review; no production implementation has been adopted or verified.
