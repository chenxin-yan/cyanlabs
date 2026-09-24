# THROWAWAY — Notes snapshot and replay recovery

Question: can an independently committed Notes index rebuild from a Sync snapshot, replay concurrent changes without gaps, and recover without presenting mismatched rows/checkpoints or falsely reporting expired history as complete?

This extends the [one-file hub experiment](hub-commit.md) for [Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26). It is not production Notes, protocol adoption or completion of that ticket. The accepted requirements remain [ADR-0004](../../docs/adr/0004-sync-semantics.md) and [ADR-0011](../../docs/adr/0011-notes-consistency.md).

## Candidate boundary

- **Sync snapshot:** one SQL SELECT binds the accepted entry's revision/content digest and the matching feed cursor. Content is fetched by that digest, never by rereading the now-current tree. A subsequent edit can happen before content retrieval without changing what the snapshot means.
- **Sync feed:** one SQL SELECT binds replay availability, observed head and an ordered bounded batch. Return the last delivered position, not the observed head, as the continuation cursor. A too-old cursor explicitly requires resnapshot; a valid caught-up cursor returns an empty batch. Conflict-only receipts never enter the accepted-content feed.
- **Content lifetime:** simulated expiry is explicit metadata, distinct from unexplained missing/corrupt bytes. Expired snapshot/event content stops that attempt and calls for a newer snapshot. Operational read failures stop progress without advancing the checkpoint. Neither case silently substitutes today's bytes for an old revision.
- **Notes replay:** each event carries its predecessor and next positions. Ignore covered duplicate delivery; reject a gap. Apply projection changes and advance the checkpoint in one Notes transaction. Readers fetch serving generation, data and checkpoint in one SELECT.
- **Rebuild:** stage a complete replacement generation privately, replay from its snapshot cursor, then atomically change the serving pointer. Keep the previous usable generation serving throughout construction/failure. Reject incomplete replacements and replacements older than the serving checkpoint. Publishing need not chase a moving hub forever: continue replay after the published checkpoint and disclose that coverage.
- **Minimum coverage:** an immediate query returns covered data or not-ready; an absent usable index is unavailable, not empty success. A covered deletion is legitimately empty. This probe does not implement request waiting/deadlines, polling or the complete freshness/status API.

The hub fixture has only one file, so its per-entry revision and global log position happen to be numerically equal. The adapter exposes cursor/from/to separately; **do not generalize this equality to the real multi-entry protocol**. Integer tokens, the cutoff table, generation names and SQL functions are throwaway shapes, not selected transport schemas.

`notes-feed.mjs` contains explicitly separated Sync-side adapters and Notes-side projection calls. Notes receives snapshot/event metadata and revision-bound bytes; its SQL touches only the `notes` schema. Both use the same disposable Postgres instance but separate transactions. The projection copies the single file's text as diagnostic data; it does not parse Markdown, implement links, or introduce independent editable Notes authority.

## Run

Start the same isolated scratch container described in [hub-commit.md](hub-commit.md#run), then run these **sequentially** from the prototype worktree root:

```sh
node --check prototypes/sync-safety/hub-commit.mjs
node --check prototypes/sync-safety/notes-feed.mjs
node prototypes/sync-safety/hub-commit.mjs
node prototypes/sync-safety/notes-feed.mjs
docker stop os-sync-commit-prototype
```

Node 24 LTS, no npm packages. The existing hub file exports its harness helpers without running its suite on import; direct invocation still runs its original checks. The new script refuses pre-existing `probe`/`notes` schemas and checks the scratch-container label. Normal completion/failure drops only schemas it created and removes its `os-sync-PROTOTYPE-notes-*` files. An externally killed harness may leave scratch state; never point this experiment at a real Store.

## Scenarios

1. No index reports unavailable; a complete snapshot makes the first generation usable.
2. An edit lands after snapshot metadata but before content retrieval; revision-bound old bytes plus replay recover it. Another edit lands after the replay batch; the published index is coherent but behind, and a minimum-position query refuses stale success until replay catches up.
3. Duplicate replay is harmless. Out-of-order delivery and an injected SQL error after projection rows but before checkpoint advancement preserve the old index.
4. Pause a real SQL transaction after applying an event: a separate reader still sees the old row/checkpoint. Terminate that transaction's backend and observe rollback. Separately SIGKILL a Node worker after commit: restart/deduplication uses the durable checkpoint and proceeds to the next event.
5. Conflict-only activity does not become an indexed edit. Accepted deletion removes the row and advances coverage without making the index unavailable.
6. Incomplete, regressive or transaction-aborted rebuild publication leaves the usable generation intact. Successful pointer publication exposes the replacement and its matching checkpoint together.
7. A simulated cursor cutoff returns explicit resnapshot, not empty success. A new snapshot recovers; an ahead-of-hub cursor is rejected.
8. Expire bytes after snapshot capture, or before applying a replayed event: stop rather than mix/skip revisions, preserve the serving generation, and recover from a newer snapshot.
9. Remove bytes without expiry metadata: this is an operational error, not a resnapshot/empty-success fiction. Restore them and resume without skipping the event.
10. Negative control: deliberately combine old snapshot bytes with a separately read newer cursor. Replay is then empty despite a missed accepted edit. This demonstrates the boundary the atomic snapshot avoids.
11. Build a backlog larger than one feed page: resume from the last delivered position, not the observed head, and apply every page without skipping commits.
12. Lose the entire Notes schema: hub state and new accepted saves remain available; a fresh snapshot reconstructs the derived index.

The pause barriers use a live `psql` transaction and an output handshake, not timing sleeps. Backend termination is confined to that transaction's own `pg_backend_pid()` in the disposable container; it is not a Postgres-server crash or host-failure test.

## Limits

One regular file and its deletion, one replay worker, one rebuild controller. No multi-file snapshot pagination, rename/directory/link effects, malformed Markdown diagnostics, malformed network inputs, cursor epochs, overlapping rebuild fencing, workload/performance measurements or production status/deadline API. Generation cleanup is omitted. Retention cutoffs/content removals are deliberately injected fixtures, **not automatic GC or retention safety**; hub revision metadata is not deleted.

The database runs on temporary memory-backed storage. SQL rollback, process termination and ordinary-file reads do not establish power-loss durability, backup consistency or multi-resource restore correctness. No native replica/Mac checks, ordinary-editor safety claim, signing/authentication setup or independent review. Main architecture documents remain unchanged.

## Recorded verification

[Captured output](notes-feed-results.txt): Node **24.20.0**, PostgreSQL **18.4**, Linux **6.18.36**. Both scripts' `node --check` commands, the original hub regression suite and the Notes suite exited **0**. Twelve Notes scenario groups passed. The hub retained its 23 scenario groups, including 14 application-child SIGKILL boundaries. Importing its helpers also exited 0 without running the suite.

Two temporary mutated copies exited **1** for the intended assertions: returning the observed hub head as a partial page's continuation would skip undelivered events; removing the incomplete-generation guard would publish an unusable replacement. Those variants were not retained as alternate implementations. The normal suite separately demonstrates the old-bytes/new-cursor counterexample.

Assertions were written alongside the fixture, not a prior red-green suite. The first run exposed a harness decoding error (`psql` emits boolean `f`, not JSON); explicitly serializing that query as JSON fixed it. Subsequent runs passed. SQL declarations execute in the scratch database; Markdown relative-link/whitespace and staged diff checks passed. There is no standalone TypeScript/lint/format configuration for these `.mjs` probes; full-stack/native gates and independent review were not run.

## Grounding

PostgreSQL 18 documents that a [Read Committed SELECT sees a statement snapshot](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED), while successive statements—even in one transaction—can see different committed states. That grounds the single-SELECT snapshot, batch and serving read used here. [Transaction atomicity](https://www.postgresql.org/docs/18/tutorial-transactions.html) grounds row/checkpoint and serving-pointer publication; the experiment observes these boundaries with separate connections and explicit rollback/termination rather than treating documentation alone as test evidence.
