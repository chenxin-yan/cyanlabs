---
status: accepted
---

# Hub-authoritative Atlas sync with explicit, recoverable conflicts

Build Sync for ordinary Atlas documents, with one hosted commit authority, offline desktop replicas and manual conflict resolution. Preserve conflicting work rather than guessing intent or making modification times authoritative. This extends [ADR-0001](0001-module-boundaries.md) under the hosting and structured Store choices in [ADR-0002](0002-hosting-and-access.md) and [ADR-0003](0003-tech-stack.md).

Build the engine ourselves with free, open-source dependencies; existing engines are references, not adopted replacements. Use ordinary-folder replicas through the desktop CLI. Do not pursue File Provider, Apple signing, FUSE or NFS mediation for v1. The owner accepts the bounded external-writer contract below rather than requiring universal preservation through filesystem mediation.

## Authority and access

- The hub runs on the hosted server ([ADR-0018](0018-nixos-server-and-declarative-infrastructure.md)) but its protocol, data and configuration must remain portable. One logical writer orders accepted operations; no peer-to-peer authority or automatic replica promotion at v1. Hub outages allow local desktop work, not new authoritative commits.
- macOS/Linux computers hold full replicas of the included Atlas tree. Ordinary editors and file managers may change them offline; Sync reconciles those changes on reconnect. No selective hydration, placeholders or eviction at v1. Cold storage remains outside live Atlas.
- The iPhone uses the web Surface, not a filesystem replica. Browser offline behavior is owned by the Surfaces decision.
- API-facing edits, including Notes edits, pass through Sync. The hub's files are not an independently editable second entry point. A local desktop edit remains pending until the hub accepts it; local save, hub commit, replica delivery and Notes indexing are distinct states.
- Preserve ordinary, independently readable files. Structured metadata belongs to Sync under the selected Postgres substrate; no other Module reads its tables or bypasses its interface. Replica bookkeeping must work offline and cannot require a connection to Postgres.

## Included material and configuration

Sync regular files and directories, their paths, file bytes and file modification times. Modification time is descriptive metadata, not a concurrency token or conflict winner. Do not promise synchronized directory timestamps, Unix permissions, ownership, ACLs, extended attributes, resource forks or hard-link relationships. Symlinks and special files are reported as unsupported, not followed or silently presented as synced. Hard-link topology is not recreated.

Include ordinary hidden files and application configuration, including `.obsidian`. The narrow baseline exclusions are Git metadata (`.git` files and directories at any depth), OS junk (`.DS_Store` and OS-generated AppleDouble metadata), and Sync internals. Do not exclude all dotfiles or all application state. Sync metadata, staged transfers, revision contents and conflicts belong outside the live Atlas tree.

Exclusions leave local contents intact; changing an exclusion must not issue a deletion. Excluded content is not promised to exist on the hub or another replica. Before a formerly excluded path is included, compare it as newly enrolled content rather than overwriting either side. Preserve designated-computer Git metadata during document-project moves; if the move cannot safely preserve excluded local contents, stop and report it. A complete repository backup must include the designated computer's `.git` separately.

Operational settings are declarative and validated: retention (including forever), owner exclusions, local root paths, scan timing, transfer limits and bulk-deletion thresholds. These are settings, not switches for alternative authority or conflict policies. Settings do not turn unsupported file kinds or selective replicas into implemented capabilities. Sync internals and path-containment protections cannot be disabled; live Git metadata remains outside this document-sync contract. Core loads configuration; Sync owns its schema. Configuration syntax is left to the map's declarative-config decision, not independently invented here.

## Conflicts and file operations

All mutations carry the relevant expected revision or expected absence. Writes with a stale base must not silently overwrite newer content. Byte-identical outcomes can be reconciled without inventing a content conflict; differing concurrent content is not automatically merged at v1.

| Concurrent operations                         | Result                                                                                                                                                                                                    |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Edit / edit                                   | Keep the accepted hub version current; preserve the incoming candidate for manual review.                                                                                                                 |
| Delete / edit                                 | Keep the accepted hub state, even if it is deleted; preserve the competing edit and deletion intent for review. Do not automatically resurrect or discard the edit.                                       |
| Rename / edit                                 | Combine at the new path only when identity is established and the operations do not otherwise conflict. Otherwise use the guarded creation/removal fallback below; competing edits must not be discarded. |
| Rename / rename, or occupied destination      | Never overwrite another entry. Preserve the proposals and ask for review.                                                                                                                                 |
| Folder deletion / descendant edit or creation | Do not silently discard the descendant. Validate the affected subtree and surface a conflict.                                                                                                             |

Sync's internal entry identity is distinct from a public note address or Core's cross-Module Ref. [ADR-0013](0013-notes-semantics.md) selects path-based Notes addresses without frontmatter IDs. Rename tracking cannot require files to contain frontmatter. Explicit Cy moves can carry known identity; filesystem observations must not treat matching names or content alone as proof of identity. File-manager and shell moves are a normal usage path, not an exceptional recovery case. The protocol must demonstrate automatic reconciliation of ordinary external moves; requiring Cy-issued moves or routine manual pairing is not an acceptable substitute. When move identity cannot be established, a healthy baseline-backed scan may automatically reconcile the resulting files as conditional creations/removals without claiming a rename. Old history stays with the old entry; the new entry starts its own history. Durably preserve candidate content and validate original preconditions before accepting the fallback; competing hub edits, occupied destinations, unhealthy or missing baselines, exclusions and bulk-deletion guards still prevent unsafe application. Identity uncertainty alone need not interrupt routine sync, but conflicting changes still require review. Bounded prototype evidence supports this fallback; it is part of the selected protocol below. Case-only renames are supported, and no reconciliation may discard pending work.

Paths preserve spelling, with consistent Unicode normalization and case-insensitive sibling uniqueness across macOS/Linux. Reject collisions rather than choosing a winner or automatically changing filenames. The working draft's lowercase naming convention is not a Sync content-rewriting rule. Reject traversal, paths outside Atlas and unsupported names; never follow a symlink encountered while applying an operation. Report an unrepresentable path instead of silently omitting it.

For explicit known-ID operations, content edits check content independently of placement so a nonconflicting file/folder move does not reject an edit solely because its path changed. Structural operations bind the reviewed source/destination placement and ancestor paths; if those change, require fresh review rather than silently retargeting the command. Folder deletion validates the complete reviewed subtree, including membership, descendant content and placement. Revalidation after an unrelated edit may proceed only with the original reviewed preconditions, not silently refreshed ones.

A folder operation must not claim success after a partial application; excluded local material must remain safe. These are owner-accepted metadata rules supported by bounded Postgres checks, not a selected production schema or directory installer. Linux probes show that check-then-rename can replace a newly occupied empty directory and scan-then-recursive-delete can erase late excluded contents. Crash recovery, macOS behavior and identity from ordinary-editor observations remain unverified; filesystem rename alone does not establish the contract.

## Manual conflict review

Preserve conflicting bytes as ordinary recoverable files in a separate Sync-owned conflict area, with the candidate's operation, path, base revision, origin and relationship to the current hub entry. Preserve a common base while available; explicitly report if it predates retained content. Never fabricate a base or let its absence justify overwriting work.

- Web/CLI expose unresolved conflicts and their contents. Notes indexes accepted Atlas content only: a conflict must not create a phantom indexed note or Project.
- Allow keeping the accepted state, accepting a candidate, or submitting an edited resolution. Choosing a deletion is an explicit resolution, not disappearance of a review item.
- Apply a resolution against the current revision and conflict state. If either changed, require a fresh comparison; a stale review cannot overwrite later work. Keep further candidates rather than replacing an earlier unresolved candidate.
- A conflicted local path must not be silently overwritten by a pull. Preserve the pending work durably and expose its status; unrelated paths can continue syncing. A locally visible pending version does not change what the hub or Notes considers current.
- Resolving a conflict releases its content into normal revision-retention policy, starting at resolution so an old candidate is not immediately purged. Unresolved candidates are never automatically aged out.

AI suggestions are deferred beyond v1. If revisited, models may propose resolutions but must not silently apply them. No hosted-model dependency is introduced into Sync. [Jev research](../research/jev-conflict-resolution.md) records why a typed classifier is not itself a merge generator or a correctness guarantee.

## Durability, history and safety

A successful mutation acknowledges a durable hub revision and stable operation identity, not delivery to every replica or completion of a derived index. The operation's content and metadata must be recoverable together after a crash before reporting success. Filesystem operations and Postgres transactions are not one atomic transaction; the commit/recovery protocol must demonstrate this guarantee rather than assume it.

Retries identify the same logical request and return its existing outcome, not a second mutation. Reusing an operation identity with different content is rejected. An interrupted connection can leave the outcome unknown to the caller; query/retry by operation identity before issuing a new mutation. Invalid input, stale revision/conflict, unsupported path, capacity failure and temporarily unavailable recovery state must remain distinguishable.

- Keep current content indefinitely. Keep superseded/deleted content for 90 days from supersession/deletion by default, configurable through forever. Unresolved conflicts and content still needed by an active commit/recovery operation are protected from collection. Reducing retention must expose the resulting purge before it is applied.
- Keep the revision log append-only, with revision/tombstone metadata and operation retry receipts retained indefinitely, independently of historical-byte retention. This accepts unbounded metadata growth; no finite retry/reset lifetime is selected. Expiring bytes does not erase evidence needed to reject stale writes or prevent resurrection.
- First-time enrollment may use a nonempty local Atlas folder, but requires a reviewed comparison of local-only, hub-only, matching and differing files before reconciliation changes either side. Matching bytes alone do not establish shared history. Apply only the approved plan with revalidation against the reviewed local and hub state; preserve competing content rather than silently overwrite or delete it. This is an accepted setup policy, not a verified enrollment protocol.
- Persist pending proposals (operation identity, original preconditions and candidate bytes/deletion intent) separately from the replica's comparison baseline. Recover a surviving proposal's outcome before deriving a replacement for it; a newer working-file save must not rewrite an uncertain request. Lost baseline state requires inventory and explicit review, not inferred deletions, automatic upload or automatic baseline reconstruction from matching bytes. A reviewed recovery proposal still checks the current reviewed revision. Erased, never-uploaded pending data cannot be recovered without another copy.
- Restoring retained content creates a new conditional revision. A restore never rewinds the log or silently overwrites concurrent work. Report expired historical content honestly.
- Verify transferred content before publication; stage interrupted transfers separately from live files. Disk-full, corrupt content and interrupted transfers must leave the previous accepted state intact. If storage cannot preserve required history/conflicts, stop accepting affected changes and report capacity failure rather than silently weakening retention.
- Watchers accelerate detection; successful complete scans reconcile missed events. Missing/unreadable roots, missing replica state or incomplete scans halt deletion inference. Root identity must be checked so an unmounted/replaced directory is not mistaken for an empty Atlas.
- Large filesystem-originated deletion batches require confirmation under a configurable threshold. Approval is bound to the reviewed paths/revisions and must be reconsidered if those change. Splitting a scan into smaller requests must not evade the guard. Small healthy deletions still use revision checks and recoverable history.

Knowing a pending operation's hub outcome does not finish local recovery: durably apply that outcome to the comparison baseline before admitting a newer proposal. Keep the outcome and local application status recoverable across either write. A recovered receipt must not reconstruct a lost baseline. Retained-original captures keep the pre-install revision and stable capture identity when entering the outbox; installing a newer hub revision does not rebase an older editor's work. Installation recovery must keep new capture and retirement blocked until the delivered baseline and local completion are recorded.

These offline-recovery and lifecycle coordination rules come from the bounded [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/cyanlabs/issues/26). Live-editor capture, installation and retirement are part of the selected protocol below; multi-entry reset remains one of its conditions.

## Ordinary-editor safety boundary

Protect acknowledged hub revisions and durably captured pending/conflicting candidates. Capture means candidate bytes and their operation record are durably staged, not merely that a watcher event or metadata change was observed. Do not knowingly install over detected local divergence: defer or preserve it and expose a conflict. Stage and verify incoming content, revalidate local state before application, and retain recovery evidence for interrupted operations.

The owner accepts that uncaptured ordinary-editor changes may be missed or lost when racing with capture, installation, deletion or finite reclamation, including late writes through displaced open descriptors or writable mappings. This can affect a completed external-editor save, not just unsaved keystrokes. History and backup cannot recover bytes they never captured. This limitation does not authorize skipping safeguards, guessing identities, destroying excluded contents or discarding captured work; no failure-frequency claim is established.

Automatic pulls and cleanup remain the goal without requiring all editors to close for routine sync. The owner selects snapshot-based retirement with a configurable **7-day default grace**, starting at durably recorded installation completion and resetting when changed content is observed and durably captured; unchanged scans do not reset it. Retire an original only after the grace elapses, its current observed bytes have a verified durable snapshot, and no active recovery operation needs that original. Revalidate before unlinking; defer detected changes or capture/integrity failures. An unresolved pending/conflict snapshot remains protected even when its mutable original is retired; unresolved status alone need not retain that original forever.

Persist retirement intent before unlinking and keep the installation receipt after retirement so retry cannot reinstall over newer work. Receipt replay must not depend on historical-byte availability. On recovery, recheck a surviving original rather than treating retirement intent as permission to discard newer observed content. A quiet interval or open-file listing is not proof that all writers have released their handles. Seven days is an owner-selected starting recovery window, not a safety threshold or measured optimum; it is separate from 90-day revision history. Retirement in the current installation journal passed bounded injected-clock, process-kill and fsync-ordering checks on Linux and macOS; this is not an elapsed seven-day trial or a production capacity result.

Target ordinary document saves and convergence once changes settle, not application-consistent snapshots of live databases, VM images or multi-file application transactions. Test representative atomic and in-place saves on both platforms; keep strict-invariant checks separate from demonstrations of the accepted limitation. The [practical safety evaluation](../research/sync-practical-safety.md) records the evidence and trade-off, not a verified installer.

## Interface to Notes and other callers

The small Sync interface provides these capabilities; exact TypeScript names belong to implementation:

- Read/list accepted entries with revisions, and obtain a consistent snapshot with a corresponding change cursor.
- Submit conditional content, create, move, delete and restore operations; recover their outcomes by operation identity.
- Read history and retained content, list/read conflicts, and submit conditional manual resolutions.
- Consume ordered committed changes after a cursor, including moves and deletions. Expose replica progress, pending/conflicted paths and actionable errors separately from accepted content.

The change feed is replayable and ordered by hub commit, not device clocks or watcher order. Consumers must tolerate replay and checkpoint only after processing successfully. Snapshot plus cursor must not lose changes occurring during a rebuild; if a cursor cannot be served, return an explicit resnapshot requirement, not an apparently empty feed. Consumers read revision-bound content or restart from a newer consistent snapshot if that content has expired. Conflict-only updates must not masquerade as accepted note edits.

Notes uses this interface rather than watching or reading the hub's Store directly. A Sync commit is independent of Notes projection success; [ADR-0011](0011-notes-consistency.md) defines Notes query freshness, read-after-write and saved-file/index-failure responses. Sync does not rewrite Markdown links or interpret note/project metadata. [Prototype: safe Notes move and link repair](https://github.com/chenxin-yan/cyanlabs/issues/34) owns any additional Sync capabilities needed for Notes to safely repair links across multiple files; this ADR does not imply an atomic move-plus-repair transaction.

## Selected commit and replica protocol

The owner selected this protocol, with the conditions below, from [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/cyanlabs/issues/26). Its [decision brief](https://github.com/chenxin-yan/cyanlabs/blob/ddde27e45053fd8a0dbbf6206ff20372b39ca1a6/prototypes/sync-safety/decision-brief.md) links the bounded synthetic evidence; none of it is production code.

1. **Capture:** a replica durably stores candidate bytes and an immutable request (operation identity plus original preconditions) in its outbox, separately from its comparison baseline. Later saves create new requests and never rewrite an uncertain one.
2. **Admit:** the hub verifies and durably stores bytes, then one Postgres transaction records the accepted revision or conflict together with the retry receipt. A batch is admitted or refused whole.
3. **Materialize:** the hub repairs committed-but-unpublished state into its ordinary-file tree before serving it. Recovery completes the committed operation; it never resubmits it.
4. **Install:** a replica journals frozen before/after state, verifies bytes in private staging, moves displaced originals aside, publishes with no-clobber renames and fsync, then settles only delivered entries into its baseline and records completion. Independent file edits, creations, deletions and known-identity moves install narrowly; other connected structural changes install as one whole-folder unit.
5. **Preserve late edits:** changed displaced originals are captured against their pre-install revision and submitted as ordinary requests, so they become conflicts rather than rebased overwrites. Originals retire under the grace policy above; captures, requests, receipts and journals remain.

Notes replays accepted multi-entry history as whole-commit pages after a consistent snapshot and cursor. Replica delivery, hub acceptance and Notes coverage remain separate facts.

### Conditions before relying on Sync

The production Sync specification must carry these as acceptance tests. Failing one returns to the owner; passing them does not reopen this selection.

- **Enrollment and reset** of a many-file replica through the reviewed comparison above, including lost-baseline recovery. This must pass before Sync first touches the real Atlas.
- **Manual conflict resolution** end to end: keep, accept, edited and deletion resolutions against the current revision and conflict state, rejecting stale reviews and keeping further candidates.
- **Capture lifecycle:** resolved captures and candidates enter normal revision retention; unresolved ones are never aged out. The prototype keeps every capture forever.
- **One writer per root and replica state.** The [desktop probe](https://github.com/chenxin-yan/cyanlabs/issues/35) showed a workable strategy, which production Sync must carry (or an equivalent) together with its race tests:
  - a kernel-held exclusive lock on the replica state, taken through Node's built-in `node:sqlite`, so it dies with the process and needs no PID file;
  - a second lock held while a root is first bound, because without it two simultaneous first starts were both admitted;
  - a stored binding between root and state that refuses aliases, overlapping roots, an unenrolled root and lost state.

  The prototype itself selected no strategy; this design comes from the probe.

- **No device numbers in stored identity.** On macOS the APFS device number changed on every boot in the probe, so the prototype's own `dev:ino` records and the probe's binding refused to run after a reboot. Linux device numbers are not guaranteed stable either. Design an identity that survives reboots and test it across reboots on both platforms.
- **A stop never waits for the hub.** The prototype's submission is synchronous: a stop during an in-flight submission waited until the supervisor killed it at the deadline. Recovery was safe, but production submissions must be abortable.
- **Batches for Notes moves** ([ADR-0022](0022-notes-move-and-link-repair.md)): one batch may mix a known-identity move with conditional content edits, and may be conditional on the Atlas position, refusing without a receipt when the position changed instead of re-evaluating. An opaque caller note is stored with the receipt and returned on lookup. Conflict listings must name entries from batch receipts as well as single edits.
- **Path portability:** define and test the Unicode-normalization and case-folding contract on Linux and default case-insensitive APFS. Prototype evidence covers ASCII names only.
- **Cost:** measure whole-folder installs and capture growth on a representative Atlas within [Deployment contract](https://github.com/chenxin-yan/cyanlabs/issues/22). A tiny fixture measured about 33\× pull write amplification for whole-folder versus 1.18\× for isolated changes; that is not a capacity estimate.

Accepted limits remain: uncaptured racing writes under the boundary above, ambiguous external moves recorded as separate create/remove histories, and no power-loss or hardware-flush certification (fsync ordering was tested only under process kills).

## Verification and remaining map work

These are accepted requirements, not implemented or verified guarantees. The earlier Atlas-index prototype used a Sync stand-in and did not establish multi-device or crash safety.

[Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/cyanlabs/issues/26) exercised the selected protocol against these obligations in bounded synthetic Linux and native macOS runs:

1. Two stale-base edits, a lost response with retry, and a stale manual resolution: no silent overwrite or duplicate commit.
2. Interruptions between content, log, tree materialization and acknowledgement; restart, hash mismatch and disk-full: one recoverable accepted outcome, never a falsely successful partial one.
3. Ordinary-editor atomic saves and in-place edits racing with pulls; rename/edit, case-only rename, destination collision, duplicate-content files and directory moves containing excluded `.git`: no guessed identity, loss of durably captured work or destruction of excluded contents. Validate safeguards and finite retirement against the ordinary-editor boundary above; report uncaptured-write limitations separately, not as preservation successes.
4. Delete/edit, new descendants under deleted directories, missing/unreadable roots, incomplete scans and bulk deletion: no accidental delete propagation or resurrected stale tree.
5. Offline/state-lost replicas returning after content expiry, unresolved-conflict retention and exclusion changes: preserved pending content and explicit reconciliation.
6. Notes snapshot/feed restart, duplicate delivery and expired cursors/content: no missed accepted change or falsely fresh index.

Bounded evidence is not production verification; the conditions above and implementation tests carry the remaining proof. If the implementation cannot meet the ordinary-editor contract, return to the owner; do not silently broaden its exception, require edits through Cy or weaken protection of captured work.

[ADR-0011](0011-notes-consistency.md) owns Notes freshness; [ADR-0017](0017-backup-and-recovery.md) owns backup and restore, including the new hub identity that forces reviewed replica reconciliation; deployment owns capacity. Backup must cover hub files, Sync metadata/history/conflicts, configuration and excluded designated-computer Git history. Deployment must size current content plus configurable retention and pinned conflicts against the existing budget; selecting 90 days does not prove affordability. No independent backup or restore has been verified here.

## Trade-offs and evidence

Manual review costs attention but avoids mistaking a timestamp or model answer for user intent. A separate conflict area keeps ordinary Atlas meaning clean at the cost of requiring explicit discovery through Sync Surfaces. Full desktop replicas and document-only metadata reduce scope but do not replace filesystem-faithful backup. Backups remain necessary even with the bulk-deletion guard and revision history.

- [Sync Module: build vs adopt, conflict/rename/version semantics](https://github.com/chenxin-yan/cyanlabs/issues/8)
- [Notes Module: index freshness, write acknowledgement and recovery](https://github.com/chenxin-yan/cyanlabs/issues/24)
- [Backup & recovery: self-built independent copies and portable restore](https://github.com/chenxin-yan/cyanlabs/issues/21)
- [Deployment contract](https://github.com/chenxin-yan/cyanlabs/issues/22)
- [Syncthing conflict semantics](https://docs.syncthing.net/users/syncing.html#conflicting-changes): preserves divergent content, mechanically chooses the current filename; not semantic merging.
- [Syncthing filesystem coverage](https://docs.syncthing.net/users/faq.html#what-things-are-synced): broader platform-dependent support than the selected document-focused contract.
- [Syncthing versioning](https://docs.syncthing.net/users/versioning.html): configurable, off by default and triggered by incoming remote replacements/deletions; not the selected hub revision model.
