---
status: accepted
---

# Durable Notes saves with an independently recoverable index

Notes acknowledges a durable Sync commit without waiting for its derived Postgres index. File reads and folder navigation use Sync's accepted state; cross-note queries use a coherent, explicitly versioned index. This prevents an indexing failure from disguising a successful save, as demonstrated by the [Atlas-index prototype](https://github.com/chenxin-yan/cyanlabs/issues/6#issuecomment-5786523460).

## Saves and authoritative reads

- All Notes mutations use the conditional operations and stable operation identity in [ADR-0004](0004-sync-semantics.md). Success means a durable accepted hub revision, not Notes indexing or replica delivery. Return the operation identity, accepted revision and a token usable as a minimum indexed position. Exact field names/encoding belong to implementation; callers must not infer global ordering from per-entry revisions.
- Indexing is asynchronous. A successful save remains successful if the index is pending, unavailable or failed; expose that condition separately. Never ask the caller to repeat the mutation to repair indexing. Do not wait for indexing before acknowledging a committed edit.
- A lost response means an unknown outcome, not rejection. Recover the outcome through Notes using the original Sync operation identity before considering another edit. Sync's same-request deduplication remains available, but Surfaces must not blindly replay uncertain mutations. Reusing an identity with different input is rejected. Preserve the local draft while the outcome is uncertain, under [ADR-0007](0007-headless-first-surfaces.md).
- Opening accepted file content and listing immediate directory entries go through Notes to Sync, independent of index availability. Return revisions with those reads. Directory create, rename/move and deletion use Sync's existing preconditions and subtree safety rules, not a second Notes writer. Include empty directories; Project navigation is ordinary folder browsing under [ADR-0001](0001-module-boundaries.md).
- After acknowledgement, authoritative reads reflect at least the accepted change, or a later accepted state; a subsequent rename/deletion may legitimately change the result. This is not a promise to retrieve an old version by its former path indefinitely. Pending replica edits and unresolved Sync conflicts are not accepted Notes content.

## Indexed queries and freshness

The index is a rebuildable catalogue of accepted Atlas content and its interpreted metadata/links. It is neither a Store of independently editable facts nor a backup. Losing it must not lose original content or metadata.

- Ordinary indexed queries may return the last usable coherent result while the index lags, rebuilds or has an operational failure. Return data and its processed Sync position from the same database snapshot. Never combine new rows with an old checkpoint or expose a partially applied commit/rebuild.
- Expose the processed position, the last observed hub position and whether the query index is ready, catching up, rebuilding or failed, with actionable diagnostics. A last-observed position is not proof of the hub's present state during disconnection. Report unknown freshness honestly; timestamps and a five-second poll interval are not completeness guarantees.
- With no usable index, indexed queries report unavailable, not an empty successful result. Indexing status and per-file diagnostics are distinct: a caught-up index can contain notes whose metadata is malformed.
- Callers may supply a minimum indexed position obtained from a save. Notes waits only within a bounded request deadline. Serve a result only when its checkpoint covers that position; otherwise report not ready/unavailable with status, never silently fall back to an older result. A later accepted edit or deletion may supersede the caller's change; coverage does not promise that the original value still appears.
- Ordinary stale reads remain available without this requirement. No maximum indexing-lag guarantee is selected here. [ADR-0014](0014-surface-runtime.md) specifies concrete request deadlines, polling, cache ordering and measurements; all Surfaces consume the same Notes semantics.

## Updating and rebuilding

Use Sync's ordered, replayable committed-change feed for steady-state updates, not filesystem watchers or a complete rebuild after every edit. Notes reads content bound to the relevant revisions through Sync's interface and never scans Sync's Store directly.

Apply a committed change's projection effects and advance its checkpoint in the same Notes transaction. Include affected derived relationships, not just the edited file's row: moves/deletions can change another note's link resolution. Processing must tolerate duplicate delivery and restart. An operational read/SQL failure leaves the previous coherent index and checkpoint intact; report the failure and resume from that checkpoint when possible. Conflict-only Sync changes must not become indexed note edits.

A malformed note is a per-file diagnostic, not a reason to stop all subsequent indexing. Record the problem against the observed revision and do not retain obsolete metadata as though it described the new file. The readable file remains available through Sync. [ADR-0013](0013-notes-semantics.md) owns valid-field recovery, unknown-property preservation and relationship diagnostics, without Notes IDs. Its linked compatibility and move-repair decisions retain the unresolved runtime/safety details; this decision does not choose parser rules.

For first setup, lost/unusable index state, or an explicit replay/content-expiry reset, build a replacement from Sync's consistent snapshot and corresponding cursor. Keep the previous usable index serving with rebuilding/stale status while constructing the replacement. Replay changes after the snapshot without gaps, and atomically publish complete replacement data with its matching checkpoint; changes after that checkpoint continue through the feed. Do not chase a moving hub head indefinitely or call the replacement current without comparing its coverage. If revision-bound content needed for the rebuild expires, obtain a newer consistent snapshot rather than mixing revisions or skipping content. A failed rebuild must not replace a usable serving index with partial data.

The checkpoint is the reconciliation position: recovery resumes ordered replay, or resnapshots when Sync explicitly cannot serve the required history. Watcher notifications, device clocks and session-local counters are not substitutes. [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/cyanlabs/issues/26) must demonstrate the underlying durable commit, snapshot/feed and reset guarantees; they are requirements, not verified implementation claims.

## Small shared interface

Notes owns these capabilities for every Surface; this is not an exact TypeScript or HTTP schema:

- Read accepted file content and list immediate directories with revisions.
- Submit conditional file/directory mutations and recover their outcomes by operation identity. [ADR-0022](0022-notes-move-and-link-repair.md) defines the outcomes of a move with link repair.
- Query interpreted content with optional minimum indexed position and coherent freshness/status information.
- Inspect index/recovery status and per-file diagnostics.

Reuse Sync's revision, conditional-operation, outcome and snapshot/feed contracts behind this interface. Do not introduce a second Notes mutation log, independent file authority, generic event bus or Surface-specific consistency policy. Metadata/query vocabulary is owned by the separate Notes semantics decision; editor behavior consumes this contract rather than redefining saved status.

## Trade-offs and verification boundary

The owner chose asynchronous indexing over waiting on every save, direct accepted-state browsing over index-dependent navigation, labelled stale queries over blanket unavailability, committed-change replay over full rebuilds on each edit, and replacement rebuilds over taking indexed queries offline. This preserves useful work during index faults but requires honest freshness, per-file diagnostics and temporary storage for a replacement index.

Future implementation checks must cover:

1. A durable save followed by index failure remains saved; operation lookup after a lost response finds that same outcome without another commit.
2. Opening files and creating/listing/moving empty folders work with the index down, subject to normal Sync safety and availability.
3. Ordinary queries disclose stale/unknown freshness; a minimum-position query returns covered results or not-ready/unavailable, never older success.
4. Malformed metadata yields a current diagnostic without old metadata masquerading as current or blocking later notes.
5. Duplicate delivery, transaction failure and restart do not expose mixed rows/checkpoints or skip accepted changes; move/delete effects include affected relationships.
6. Rebuilds preserve the old usable index, handle changes during snapshotting, switch atomically and recover explicitly from expired cursors/content.

These are acceptance scenarios, not tests run by this decision. The bounded prototype established feasibility and exposed partial failure; it did not verify this production contract. [ADR-0016](0016-notes-editor-fidelity.md) specifies editor fidelity and save scheduling against this contract; its synthetic prototype does not verify real Notes/Sync integration. No new metadata schema, latency guarantee, production implementation or migration is selected here.

Decision: [Notes Module: index freshness, write acknowledgement and recovery](https://github.com/chenxin-yan/cyanlabs/issues/24), confirmed by the owner in live discussion.
