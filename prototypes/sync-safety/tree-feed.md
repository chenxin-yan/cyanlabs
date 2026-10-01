# Multi-entry snapshot and whole-commit replay

**Throwaway protocol evidence, not production Sync or Notes.** For [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26), following the [decision brief](decision-brief.md). No protocol is selected and the ticket remains open.

**Native follow-up:** the later [Mac verification checkpoint](macos-current.md) reran this suite and its relevant dependencies successfully. Mac deferral statements in the original Linux checkpoint below describe that earlier evidence boundary.

## Question and mechanism

Can the current multi-entry accepted history rebuild and incrementally update a Notes-like projection without mixing snapshot versions, skipping commits or exposing half a structural change?

[tree-feed.mjs](tree-feed.mjs) uses the existing [directory admission](directory-state.sql) and [whole-batch admission helper](scan-fallback.mjs). Candidate bytes are verified/stored before admission, then the existing [hub repair](subtree-lifecycle.mjs) materializes accepted state before the fixture acknowledges. A multi-entry batch produces one accepted generation/history row; retries recover that same result, and conflict-only receipts never become accepted-content events. This is not a second event log.

The Sync-side adapter:

- Captures the whole accepted tree and its hub-generation cursor in one SQL statement. The fixture starts at generation10, with different entry content/placement revisions and a known seed history floor. It does not invent earlier history.
- Reads bytes by captured digest with integrity verification, reusing [the one-file content helper](notes-feed.mjs). A later rename, edit or deletion does not retarget the read to today's pathname.
- Reads the replay floor, observed head, cursor's base tree and bounded whole-commit page in one statement. Returned rows must be adjacent **and the page must contain the expected number of commits**. The continuation is the last delivered commit, not observed head. A valid caught-up empty page, explicit expiry, and an unexplained history gap are different outcomes.
- Derives per-entry row changes from consecutive recorded trees. Folder moves change descendant paths even when descendant revisions are unchanged; directory deletion removes all descendants. Empty directories remain representable.

The Notes-side projection uses real per-entry rows in [tree-feed.sql](tree-feed.sql), reusing [notes-feed.sql](notes-feed.sql)'s generations, serving pointer and publication rules. Snapshot installation and each commit's row effects/checkpoint are transactional. Readers obtain pointer, position and rows from one statement snapshot. Rebuilds remain private while an old usable generation serves, then publish atomically without regressing coverage. A minimum-position query returns covered data or not-ready/unavailable.

The hub generation, entry versions, Notes processed position and replica delivered baseline remain distinct. No replica coverage cursor was added.

## Scenarios

The harness has twelve named groups:

1. Seeded cursor boundary, unavailable projection, nested/empty directories and shared-digest content.
2. Three-entry batch as one commit; snapshot-bound bytes plus replay across later edits and a folder move.
3. Five affected path rows (the moved folder plus four descendants), shared-digest protection and complete directory deletion. Descendant versions remain unchanged; the moved folder's placement version advances.
4. Stable retry receipt, changed-input rejection and conflict-only exclusion.
5. Bounded pagination, duplicates, missing base/interior/head history, ahead cursors and invalid arguments.
6. Out-of-order replay, SQL exception, backend termination and post-commit worker SIGKILL recovery.
7. Atomic snapshot installation across failure.
8. Private rebuild and complete, nonregressing publication while the hub moves ahead.
9. Explicit cursor/content expiry without skipped commits; retained metadata and resnapshot recovery.
10. Unexplained missing/corrupt bytes preserve the old rows/checkpoint until repaired.
11. **Negative control:** combining an old tree with a separately read newer cursor falsely claims coverage and misses an accepted edit.
12. Complete projection loss leaves hub state, saves and accepted reads working; resnapshot reconstructs the projection.

Transaction barriers hold an actual Postgres transaction while a separate connection checks visibility. Backend termination demonstrates rollback; a worker killed after commit demonstrates durable checkpoint recovery. These are process-crash checks, not power-loss tests.

## Review-discovered gap

The initial implementation checked adjacency only among returned rows. Hiding the head at generation16 made `feed(15, 2, 16)` return an apparently successful empty page and `feed(14, 2, 16)` a short page. Neither falsely advanced the checkpoint, but both silently accepted unexplained missing history.

An independent parent probe reproduced both failures against the reviewed source (Node exit1). The fix additionally requires `events.length === Math.min(limit, observedHead - after)`; both cases are now permanent assertions. The unchanged parent probe passed afterward (exit0). Focused source re-review found no further issue. Reviewer findings and parent runtime verification are separate evidence.

## Run

Use Node **24.20.0** with the owned, labelled PostgreSQL18.4 disposable container described in [hub-commit.md](hub-commit.md). No new dependency is required. Run from this directory:

```sh
SYNC_PROTOTYPE_CONTAINER_CLI=podman node tree-feed.mjs
```

All database suites sharing `probe`/`notes` must run serially, with those schemas absent at entry. The harness verifies the exact container's throwaway label, creates only its scratch schemas and generated temporary hub tree, and removes what it owns in `finally`. The old Notes harness now uses the shared `containerCli` selection for its inspection/barrier calls and has import-safe helper exports; its historical assertions are unchanged.

## Verification

Parent [Linux acceptance output](tree-feed-linux.txt) records **134 scenario groups**: 12 multi-entry feed, 12 one-file feed, 23 hub, 18 directory, 29 subtree-lifecycle and 40 scan-fallback. All six commands exited0, serially on a fresh PostgreSQL18.4 container with Node24.20.0, Python3.13.15 and Linux6.18.36. Database settings were `fsync=on` and `synchronous_commit=on`; runtime source hashes matched before/after verification. Counts include explicitly labelled negative demonstrations, not just preservation checks.

The [negative evidence](tree-feed-negative.txt) preserves the independent missing-head red/green probe and three parent mutants. Each mutant's Node process exited1 for the intended assertion: using observed head as continuation, ignoring descendant derived paths, or checking only the primary ID before expiring shared bytes. Their wrapper exited0 because these failures were expected. Source review and focused re-review were read-only, not runtime certification.

Node syntax, Python AST, Markdown local links/anchors, whitespace/NUL, credential-pattern and Git diff gates passed. The owned scratch schemas and synthetic trees were absent after the runs; the labelled database was stopped, and owned mutant source copies were removed with logs retained. Historical evidence logs were not rewritten. The unchanged incoming-installer suites were not rerun, and no current Mac verification is claimed.

## Limits and next decision

- Whole-tree JSON history and one-statement snapshots are deliberately small, serialized fixtures. This does not select a production schema, delta format, transport, cursor encoding or paginated snapshot protocol.
- The adapter/projection boundary is logical within the harness, not a deployed authorization boundary. The projection demonstrates entry/path effects, not Markdown parsing, diagnostics or link-resolution changes required of full Notes.
- Fixture expiry uses explicit markers and an artificial replay floor; metadata is not purged. It refuses any digest referenced by a live accepted entry, including reuse at a different ID. It is **not GC**, does not coordinate concurrent collectors or active snapshot pins, and does not implement re-admission of an expired digest. Current-journal retirement/capacity remains separate work.
- Content fixtures are UTF-8 text, names follow the existing ASCII metadata probe, and no new Unicode/native filesystem portability evidence is established.
- Source review, deterministic interleavings and SIGKILL do not establish general concurrent-worker safety, backup/restore consistency, real full-disk behavior or power-loss durability.
- The installer and replica settlement are unchanged. Latest native Mac work remains owner-deferred; historical Mac runs do not certify this code.

This extends the existing one-file feed experiment rather than claiming a feed was previously absent. Owner review, current-journal retirement/capacity and the other [decision-brief gates](decision-brief.md#decision-gate-and-follow-on-order) still precede any complete protocol selection.
