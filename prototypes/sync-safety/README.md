# Sync ordinary-editor safety — partial, throwaway evidence

**Unresolved decision:** [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26). This is not production Sync, an accepted protocol, or a completed ticket. The owner now accepts a bounded external-writer contract for the self-built ordinary-folder engine, recorded in main's ADR-0004. Older investigations retain their original evidence and scope; they do not reinstate universal late-writer preservation as the current requirement.

## Run

With Node supporting direct TypeScript execution (tested Node v26.10.0):

```sh
node prototypes/sync-safety/editor-races.ts
node prototypes/sync-safety/retained-install.ts
```

Each script creates and removes only its own synthetic temporary directory. No Atlas, user editor process, network provider, or production Store is used. SSH was used with owner permission to run the same scripts on `cyan-macbook` (macOS 14.7.1 / Darwin 23.6.0); Linux was kernel 6.18.36. Captured stdout is adjacent to the scripts. Both commands exited 0 on both hosts. Assertions confirm the named interleavings, not general Sync correctness.

## Findings

1. Checking a local file, copying a backup, then replacing it loses a save occurring after the check, whether the editor writes in place or uses atomic replacement.
2. Moving the actual original inode into protected storage preserves later writes through an already-open editor descriptor. A copied snapshot does not capture subsequent writes to that inode. Unlinking that inode before the descriptor closes can still lose the edit.
3. No-clobber publication using a hard link safely stops when an editor has occupied the destination. It does not by itself solve all races or directory operations.
4. A bounded installer retaining the displaced inode recovered from injected process SIGKILL after durable intent preparation, displacement, publication and completion. An editor descriptor held by the harness survived the Sync child termination; writes during the outage and after recovery remained readable from the retained file. Recovery left an observed dirty original path untouched and did not overwrite an occupied destination.
5. A separate [hub commit experiment](hub-commit.md) checks real files plus Postgres, stable retry receipts, stale edits/resolutions, retained conflicts, and process-crash recovery. It does not use or validate the replica installer. Its candidate commits verified bytes before SQL and repairs the ordinary-file tree before serving; SQL commit and tree publication are not atomic.
6. The [Notes snapshot/feed experiment](notes-feed.md) extends that one-file hub with revision-bound snapshot reads, ordered replay, transactional projection/checkpoints, replacement generations, and explicit simulated cursor/content expiry. It does not establish multi-file snapshots, production Notes behavior or retention safety.
7. The [offline-recovery experiment](offline-recovery.md) checks stale proposals after historical-byte expiry, a separately retained pending outbox, and review-only behavior after losing the comparison baseline. It leaves working files untouched: full reset/installation, native safety and automatic retention remain unverified.
8. The [directory experiment](directory-safety.md) checks explicit-ID moves, reviewed-subtree deletion and metadata admission against concurrent changes. Linux directory probes preserve `.git` in a quiescent move but reproduce unsafe replacement/deletion races; only empty-directory removal supplies a bounded safe stop, not a complete installer.
9. The [retirement experiment](retirement.md) captures late observed writes into frozen snapshots, retires originals under a clock-injected grace policy, respects recovery pins, and preserves retry receipts after unlink/history expiry. Linux and macOS runs separately demonstrate the accepted losses from uncaptured descriptor/mapping writes; these are not preservation successes.
10. The [lifecycle experiment](lifecycle.md) connects the existing hub, frozen outbox, installer and retirement for one text file on Linux and macOS. Crash checks require local outcome/baseline application to finish before new capture, fence cleanup through installation recovery, and preserve the old revision when importing retained-original snapshots as real hub conflicts.
11. The [Neovim save experiment](editor-saves.md) exercises actual in-place and replacement saves on both platforms, including captured conflicts, lost acknowledgements and open-editor reload/save/retirement. Forced stale-buffer overwrites are separately labelled limitations; GUI warnings and arbitrary editor profiles are not certified.
12. The [directory journal experiment](directory-apply.md) checks native no-clobber publication, normal/case-only moves and empty-directory deletion across process crashes on both platforms. Real embedded Git repositories remain usable in the restricted fixture; a separate linked-worktree counterexample shows why unchanged `.git` bytes are insufficient. That worker still rejects nonempty deletion; general live Git relocation remains unproven.
13. The [nonempty deletion coordinator](directory-delete.md) retains two reviewed leaves, removes directories only when empty, and joins completion-fenced per-file retirement to a frozen local outbox. Late exclusions block partial delivery without releasing originals; captured late edits retain pre-delete causality. Its standalone fixture is not integrated hub admission or a general reconciliation engine.
14. The [subtree lifecycle integration](subtree-lifecycle.md) joins real Postgres subtree admission, durable hub objects, replica deletion/retirement and descendant conflict outcomes. Delivery uses the recorded accepted generation; late captures use original per-entry content versions. It leaves manual resolution, reset/reconciliation and production ownership/collection unresolved.

15. The [external-move observation probe](move-observations.md) records which physical observations survive ordinary moves and replacement saves across scanner downtime on both hosts. It distinguishes automatic tree convergence from entry-history continuity; the owner accepted guarded conditional creation/removal without joined history as an ambiguity fallback. That observation probe does not implement reconciliation; the bounded admission/recovery follow-up is below.

16. The [guarded scan-fallback experiment](scan-fallback.md) joins a flat scan's frozen candidates and original conditional changes to one Postgres batch outcome and baseline settlement. It reuses the subtree materializer; repeated-scan liveness, outbox retirement and replica-pull integration remain outside this one-batch fixture.

17. The [repeated-scan and incoming-handoff experiment](scan-cycles.md) follows accepted batches with fresh scan identities and successive stationary-file pulls. It tests request archival, cancellation, retained-original causality and per-installation grace; it is not recursive incoming reconciliation or a complete feed cursor.

18. The [dependency-scoped incoming journal](incoming-journal.md) delivers file/folder creation, deletion and moves with connected-subtree recovery fences while disjoint branches progress. It preserves undelivered placement when settling a local edit, retains actual originals and captures late observed work at its pre-install revision. Whole-subtree replacement, temporary visibility gaps and indefinite retained-tree storage are explicit prototype limits—not a selected production installer or tree-retirement policy.

## Candidate, not selected protocol

Prepare incoming bytes and intent before moving anything. Retain the displaced inode itself. Publish without replacing an occupied destination. Recover the same operation, rather than displacing a second file on retry. Retained files must remain discoverable as potentially changing local work, not be treated as immutable archived bytes. The probe reads them directly; a production pending/conflict collector is not implemented.

[Reclamation research](reclamation-research.md), the [Syncthing/Unison comparison](established-engines.md) and [mediation feasibility](mediation-feasibility.md) investigated the earlier universal guarantee. The owner subsequently rejected the Apple signing route and accepted bounded external-writer protection, without abandoning automatic pulls/cleanup or adopting another engine. File Provider/FUSE/NFS mediation is not the v1 route. The retirement experiment supports snapshot-based eligibility, not proof that every writer has closed.

**Unresolved cost:** the retirement probe removes mutable originals, but retains all capture objects and receipt metadata. Production snapshot/history GC, scheduler behavior and workload/capacity costs remain unverified. Storage exhaustion must stop affected work rather than discard protected candidates.

## Evidence boundary

- Original scripted interleavings use real filesystem operations, not editor applications. The Neovim experiment adds actual headless editor saves with controlled settings/hooks. These are counterexamples and bounded positive checks, not an exhaustive concurrency proof.
- File probes use a single regular file; the directory probes add tiny reviewed subtrees. All use private synthetic paths, the same filesystem, and no unrelated writers into Sync internals. Hard-link publication and rename require compatible filesystem placement.
- SIGKILL is process-crash evidence, not power-loss durability. No fault injection between every syscall, torn journal recovery, disk-full/corruption test, or proof of filesystem flush guarantees.
- The original replica scripts do not cover the hub protocol. Separate hub and Notes experiments cover one fixed file's conditional commit, deduplication, conflicts, recovery, snapshot/replay and explicit history-expiry reset only. The offline experiment adds bounded state-lost classification and conditional proposals, not a complete replica recovery protocol. The original directory experiment adds metadata-level moves/deletion and bounded Linux `.git` checks. The later native directory journal adds restricted cross-platform move/empty-delete recovery; the nonempty-delete coordinator joins two leaves to retirement, and the subtree lifecycle joins those steps to real hub admission/conflicts, not complete safe live directory application. The lifecycle experiment joins the one-file components on both platforms, not a complete multi-file replica protocol. General retention, multi-file snapshot/publication, inferred bulk deletion, full excluded-content reconciliation, Unicode portability and symlink containment remain unverified.
- No general filesystem identity tracking claim. File-install comparisons recognize an operation's own retained incoming inode; the directory journal uses an explicitly reviewed directory identity within one operation, not watcher-based or permanent inode identity.
- No full selected-stack integration claim: these experiments use Node built-ins and Python stdlib/native libc calls without an Effect/Drizzle application scaffold. The separate stack verification ticket owns the replacement dependency bundle.

The owner accepted partial offline/directory rules, the bounded external-writer contract, snapshot-based retirement policy and local lifecycle coordination rules, recorded in main's ADR-0004. No complete replica protocol or native mediated-filesystem architecture has been accepted.
