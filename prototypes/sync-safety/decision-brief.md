# Sync protocol decision brief — evidence, not selection

**Status: the owner selected this candidate with conditions; see [ADR-0004](https://github.com/chenxin-yan/os/blob/main/docs/adr/0004-sync-semantics.md#selected-commit-and-replica-protocol).** The rest of this brief is the evidence presented for that decision. For [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26), under [Map: OS architecture spec](https://github.com/chenxin-yan/os/issues/1).

Runtime evidence baseline: **`dc9443e9749262aecabd37dc73afa45661b98bb5`**. Canonical requirements are main's [ADR-0004](https://github.com/chenxin-yan/os/blob/e0dfb655badc6f9e6ba933d5b369efc1ec6b42c2/docs/adr/0004-sync-semantics.md) and [ADR-0011](https://github.com/chenxin-yan/os/blob/e0dfb655badc6f9e6ba933d5b369efc1ec6b42c2/docs/adr/0011-notes-consistency.md), not the older copies on this prototype branch. This brief selects no protocol and changes neither ADR.

## Recommendation

**Stop expanding installer granularity for now.** The candidate has substantial bounded evidence for preserving captured work and recovering isolated file operations. More folder optimizations would not close the main remaining integration gaps.

The bounded multi-entry feed, current-journal retirement/capacity and native Mac follow-ups have now run. **Return the evidence to the owner**, rather than expanding the installer again. Disposition enrollment/reset, manual conflict resolution and remaining portability gaps explicitly; keep the ticket open until the owner chooses the protocol and any remaining conditions.

**Follow-up evidence:** the [multi-entry snapshot/feed proof](tree-feed.md) now implements the bounded experiment below against the existing directory history. Parent Linux acceptance passed twelve new groups and the relevant dependency regressions; the mechanism document records exact scope, review findings and limitations. This brief's original `dc9443e` evidence baseline remains historical. Owner protocol selection remains open. The owner subsequently resumed the [current native Mac gate](macos-current.md): 610 groups and four supplementary default-filesystem probes passed within its documented scope.

**Retirement follow-up:** [current-journal retirement and capacity](incoming-retirement.md) now exercises the existing journal's seven-day-default grace, captured-change resets, recovery pins and durable snapshot/intent retention. Corrected sources passed 617 groups and thirteen supplementary parent probes on each host, with storage workloads on Linux and Mac. Its negative evidence includes grace and durability counterexamples that earlier broad suites missed. Mutable originals retire; captures and metadata do not. The tiny workload exposes whole-owner storage/write costs, not production affordability or complete GC.

## Candidate in one chain

1. **Capture locally:** flush exact candidate bytes and immutable request identity/original preconditions separately from the comparison baseline. Later saves do not rewrite uncertain requests.
2. **Admit at the hub:** verify/store bytes before a Postgres transaction records accepted state/history or a conflict, together with its retry receipt. Same request means same outcome; different input under the same identity is rejected.
3. **Repair before serving:** materialize committed hub state into ordinary files. SQL commit and filesystem publication are not atomic; a committed-but-unavailable operation must recover, not be resubmitted as a new mutation.
4. **Deliver locally:** recover a journal with frozen before/after values, retain actual displaced originals, publish verified private bytes without clobbering occupants, then settle only delivered entries. Pure file edits/creates/deletes/moves are narrow; other connected structure stays whole-owner.
5. **Preserve later work:** capture changed held originals at their pre-install content versions. A move alone permits a current edit at its new path; newer content or deletion yields a preserved conflict. Replica delivery is not the same fact as hub acceptance or Notes coverage.

Sources: [hub ordering](hub-commit.md), [subtree integration](subtree-lifecycle.md), [scan/outbox coordination](scan-incoming.md), [incoming recovery](incoming-journal.md), [known-ID moves](file-move.md). These are connected candidate mechanisms, **not one fully verified end-to-end production protocol**.

## Evidence against the ticket

The table preserves the original `dc9443e` checkpoint; the linked follow-ups above supersede its feed, retirement and Mac gaps only within their stated scope. “Historical” means a successful earlier bounded experiment, not a rerun of all current source. Test counts are scenario groups, not completeness measurements.

| Obligation | Evidence we have | What it does not establish |
| --- | --- | --- |
| Durable hub admission, retries and publication recovery | [One-file hub](hub-commit.md): 23 groups; [subtree lifecycle](subtree-lifecycle.md): 29, including original preconditions, committed-but-unavailable recovery and real descendant conflicts. Historical Linux/Mac integrations. | Production materializer ownership/fencing, real full-disk or power-loss durability, backup/restore consistency. |
| Pending state, ordinary saves and incoming work | [Current move checkpoint](file-move.md#parent-verification): **476 Linux groups** across seven suites, four unchanged parent red/green probes, source review and a receipt-recovery mutant. [Real Neovim saves](editor-saves.md) and [one-file lifecycle](lifecycle.md) supply historical native editor/lifecycle evidence. | Latest native Mac behavior, every editor/write race, complete transport/scheduler behavior or whole-replica delivery coverage. |
| Moves, deletion, exclusions and unhealthy scans | Current gates cover known-ID/case-only moves, both endpoint reservations, duplicate bytes, tombstones, subtree fallback and aggregate deletion protection. [External observations](move-observations.md) and [guarded fallback](scan-fallback.md) support ordinary ambiguous moves as conditional create/remove. | General Unicode/case-insensitive portability, arbitrary live Git relocation or finest-grained folder progress. Affected excluded material may safely stop structural delivery. |
| Retirement and captured-candidate lifetime | [Retirement](retirement.md), [lifecycle](lifecycle.md), [subtree lifecycle](subtree-lifecycle.md) and [scan cycles](scan-cycles.md) test completion fences, grace, captures and original unlink in earlier bounded integrations. | Applying that policy to the **current incoming journal**, whose originals/journals remain indefinitely pinned; complete blob/candidate GC, conservative real-clock behavior or workload/capacity costs. |
| Offline return, expiry and lost baseline | [Offline recovery](offline-recovery.md): 14 historical groups; current journal/outbox checks refuse baseline reconstruction, retain original intent and preserve malformed legacy evidence for review. | A reviewed multi-entry enrollment/reset procedure or complete multi-entry manual conflict-resolution lifecycle. One-file reviewed proposals are not a full reset installer. |
| Consistent snapshot/cursor and Notes replay | [Notes feed](notes-feed.md): **12 historical groups**, with bounded pagination, duplicate/restart recovery, atomic projection/checkpoint, private rebuilds and explicit simulated expiry. | Multi-entry snapshots/commits, directory path effects or integration with the current directory history. In that old fixture, per-entry revision happens to equal global position. |

That baseline's 476-group run did **not** rerun every historical suite. [Captured Linux output](file-move-linux.txt) records Node24.20.0, Python3.13.15, PostgreSQL18.4, Linux6.18.36, `fsync=on` and `synchronous_commit=on`. Earlier Mac evidence used native working files with Postgres inside the existing Linux Podman VM. It does not certify later source changes.

## Accepted limits versus unfinished obligations

**Already accepted policy, not new concessions:** ordinary files and independent editors; strict protection of acknowledged/captured work, but no universal recovery of uncaptured racing writes; ambiguous external moves may become separate conditional create/remove histories; configurable seven-day initial retirement grace; indefinite causality/tombstone/retry metadata. Exact policy remains in ADR-0004.

The [three retirement loss demonstrations](retirement.md#limitations-deliberately-demonstrated--not-preservation-successes) are accepted-limit counterexamples, not preservation passes. A quiet period does not prove writers are gone. Detected divergence, captured candidates, exclusions and original preconditions still require protection.

**Not accepted as production substitutes:** forever-pinned held trees instead of the selected retirement policy; ASCII-only handling as the complete path contract; whole-subtree replacement costs as a measured capacity result; `(dev, ino)` checks as permanent identity; serialized harnesses as deployed worker fencing. SIGKILL/fsync-call checks are not power-loss proof.

**Mac was owner-deferred at this brief's baseline.** The owner has since resumed it; the [native follow-up](macos-current.md) records matching sources, fresh disposable databases, case-sensitive alias fixtures and portable fsync instrumentation. Its separate default-filesystem probes do not certify every case-insensitive behavior. The [Podman diagnosis](podman-exec.md) remains an environment limit, not permission for a retry shim, VM restart or host configuration change.

## Next bounded experiment: multi-entry snapshot and replay

**Historical plan, now exercised by the [multi-entry feed follow-up](tree-feed.md).**

**Question:** can the current accepted multi-entry history rebuild and incrementally update a separate Notes-like projection without mixing snapshot versions, skipping commits or exposing half a structural change?

### Reuse, do not replace

- [directory-state.sql](directory-state.sql) already commits `directory_state`, one full-tree `directory_revisions` row per accepted generation, and request receipts atomically. Conflicts do not append an accepted tree revision. [scan-fallback.mjs](scan-fallback.mjs) exposes `admit()` for whole-batch decisions.
- Adapt the boundaries demonstrated in [notes-feed.mjs](notes-feed.mjs) and [notes-feed.sql](notes-feed.sql): bound snapshot metadata/cursor, revision-bound bytes, ordered replay, one transaction for projection plus checkpoint, private replacement generation and atomic serving pointer.
- For this tiny proof, read a whole-tree snapshot in one statement and page **whole accepted commits**, initially using existing recorded trees rather than inventing a delta log. This is a proposed experiment shape, not a production storage/transport choice. Snapshot streaming/pagination is outside this first slice.
- Keep hub commit position, each entry's content/placement versions, Notes processed position and replica delivered baseline distinct. A Notes cursor must not become a replica “all delivered” receipt.

### Pass/fail targets

1. Seed different entry revisions and a distinct hub generation. Capture tree plus cursor consistently; commit edits/moves/deletions before blob reads. Rebuild from captured digests, then replay to the expected accepted tree—never substitute current-path bytes.
2. Deliver more commits than one feed page. Continue from the last delivered commit, not observed head. Handle duplicate delivery and reject gaps/invalid cursors. A seeded boundary is not fabricated earlier history.
3. Apply a multi-entry accepted batch and a folder move/deletion as complete projection changes with their checkpoint. Descendant paths must change even when descendant content versions do not. An independent reader must never see half a commit, including across SQL failure and worker restart.
4. Keep conflict-only receipts/candidates out of accepted-content projection. Saves and accepted reads remain independent of projection availability; minimum coverage returns covered data or not-ready/unavailable.
5. Keep a usable generation serving while a replacement builds. Reject incomplete/regressive publication; replay commits arriving during the rebuild without chasing an indefinitely moving head.
6. Inject historical cursor/content expiry explicitly; require resnapshot without skipping revisions. Missing/corrupt bytes without expiry evidence are operational failures. Do not expire current referenced content or present fixture expiry as a GC implementation.

Use the established Node24/Python/Postgres tools and owned synthetic fixtures only. Run relevant old feed/hub and changed multi-entry regressions serially; establish meaningful negative controls. The old Notes harness hardcodes `docker` in its inspection/barrier calls, while current helpers support `containerCli`; address that harness portability seam explicitly before a Podman run, not with an environment workaround.

**Out of scope for this experiment:** Notes parsing/link-resolution implementation, UI, production schemas/transport, snapshot pagination, replica delivery cursors, installer changes, retention GC or Mac access changes. It is a feed/rebuild proof with structural path effects, not a complete Notes implementation.

## Decision gate and follow-on order

1. Review the [completed bounded multi-entry feed experiment](tree-feed.md).
2. Review the [current-journal retirement and measured costs](incoming-retirement.md), including corrected grace/durability failures and indefinite capture/metadata retention. No general blob GC or production capacity claim follows.
3. Review the [pre-retirement native Mac gate](macos-current.md) and the latest retirement Mac evidence linked above, including their distinct coverage limits. Separately disposition the remaining multi-entry enrollment/reset, manual resolution and portability gaps before claiming those workflows supported.
4. Return the evidence and residual limits to the owner. Only explicit acceptance selects the protocol, updates the canonical architecture and resolves the ticket. Then follow `/to-spec` → `/to-tickets` → `/implement`; this brief is not that authorization.

**Verification of the original brief:** source/document/log inspection only; no runtime suite, database, SSH or new experiment was executed while writing it. Historical results above remain attributed to their original artifacts. A fresh independent reader/evidence review found no issues and judged the brief ready for owner review, without certifying runtime execution or selecting a protocol. Local Markdown links/anchors, whitespace/NUL and Git diff checks passed.
