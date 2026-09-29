# THROWAWAY — real scans coordinated with the incoming subtree journal

Question: can a replica take its outgoing work from real repeated scans while it receives pulls through the [dependency-scoped incoming journal](incoming-journal.md)? The scans must not invent deletions or rewrite uncertain requests. An unresolved conflict must not stop unrelated owners. This follows that journal under [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26). It is **not** a selected Sync protocol. One serialized seam is tested: the [coordinator and harness](scan-incoming.mjs), plus an `observe` action and a multi-request outbox fence in the [native worker](incoming-journal.py).

## Candidate mechanism

- **Durable multi-request outbox.** Each frozen request is one record, `state/outbox/<id>.json`: the request, its persisted owner keys, the touched entries' `before`/`after` baseline values and its structural signatures. This replaces the incoming fixture's single `outbox.json` convention; there is no second queue. For structural delivery, the incoming worker fences every owner listed in any record. For [stationary-file delivery](stationary-files.md), edit-only records protect their explicit entries; structural records still fence their full owners. `send` walks every record by its own identity. It records the outcome, settles only `after` over `before`, archives `{request, outcome}` to `sent/`, and only then removes the record. A conflict stays queued with its recorded outcome.
- **Observation.** The native `observe` action reuses the journal's root/configuration/baseline gate. For each top-level owner it takes two descriptor-relative no-follow inventories (`scan`/`subtree`) and requires them to match. It re-lists the root at the end. Changed file bytes are then read again through the existing verified `body` helper, which checks identity, hash and stability. They are flushed into `state/objects` before the Node side publishes any request. Top-level exclusions are not owners. An excluded name, unsupported kind, unreadable directory, top-level case collision, unstable or incomplete inventory stops that owner only.
- **Reservations.** An unfinished journal reserves all of its connected owners, source and destination alike. A per-file journal (stationary edit, [isolated creation](file-create.md) or [deletion](file-delete.md)) conservatively reserves its whole top-level owner from live scans until it finishes, although eligible incoming siblings still install. They are not observed, so held/staged absence is neither a deletion nor an empty folder to upload. A cancelled pre-displacement journal is durably `cancelled` before the next scan captures that owner.
- **Waiting versus known conflict.** If an owner's request has an unknown outcome, or an accepted outcome not yet settled, the owner **waits**. It is observed for structural coverage only; nothing is captured and no overlapping replacement is made. Once a conflict is recorded, a later stable observation that differs becomes a **separate immutable candidate**: a fresh request derived against the same unsettled baseline, so it keeps the original preconditions. The earlier requests are never rewritten, and the new candidate is never reinterpreted against the current hub.
  - The candidate covers every owner of the conflicted requests it touches, so a changed side of a conflicted cross-owner move keeps the unchanged removal/creation side.
  - Deduplication uses a per-owner observation signature stored in each record's `seen`. It covers the baseline context and observed kind/digest of the paths that **differ** from the baseline, not fresh entry UUIDs. Repeated or returning observations add nothing, and a [stationary-file](stationary-files.md) delivery to an independent sibling does not make unchanged conflicted work look new.
  - An unchanged conflicted owner neither repeats nor stops a disjoint new creation.
- **Derivation.** Node compares each owner's observation with its baseline paths and kinds. It produces conditional edits, whole-subtree removals and creations with fresh entry IDs, using `decide` preconditions. Moves are never inferred from names, bytes or inodes, so an external move or case-only rename is a removal plus a creation. Edit-only owners become one request per owner. Filesystem-name tables are `Map`s, and the test listings use null-prototype objects: `__proto__`, `constructor` and `toString` are ordinary valid names, not bans.
- **Conservative structural coupling.** Every owner with a creation or removal joins **one** structural request, because the scan cannot tell which removal pairs with which creation. Structural requests are frozen only when coverage is complete: every owner must be observed, no journal can be unfinished, and every waiting owner's current structural drift must already appear in its frozen signatures (`unfrozen-structure`). A later candidate whose conflicted partner owner is unhealthy or waiting stops as `component-review`. If any owner is stopped, new structural work reports `incomplete-coverage`; unrelated healthy edit candidates may still proceed.
- **Bulk guard.** Before partitioning, the guard counts every removed entry across the complete candidate set, including each removed folder's descendants. Above the configured threshold, only an approval matching the fingerprint of the exact removal expectations releases that structural request. Edit-only owners still proceed.
- **Settlement.** Settlement applies the precomputed frozen `after` values to the original baseline entries only. It never imports hub placement or content for unrelated or undelivered changes, and it never rewrites working files. Held-original late writes still go through the existing collector at their pre-install versions.

## Deliberate ceilings

- `ponytail:` all structural owners are coupled into one batch. Pinned journals, unobserved owners or unfrozen drift on a conflicted owner block **every** creation/removal until they clear. Unrelated edits and pulls still progress. Finer coupling needs identity evidence this prototype does not have.
- A waiting owner's later save survives only as working material until recovery. After a known conflict, distinct stable observations become separate candidates with conditional outcomes. Even if a later candidate is accepted, the older conflicted request remains queued and fences its owners for manual review. There is no resolution UI or candidate pruning, and intermediate saves between scans are not promised.
- Captured objects that are never published (bulk review, blocked structure, crashes) are not reclaimed. Outbox archives, outcomes, journals and held trees are kept forever.
- Tiny ASCII fixtures with owner-level fencing and one serialized worker, SIGKILL only. There is no watcher, daemon, timer, cursor, Unicode, parallel worker, power loss, disk-full or hostile-filesystem containment. The two matching inventories are not a writer-free proof.
- The `unreadable` case uses `chmod 000` and expects `EACCES`, so it assumes a non-root runner.

## Run

Use the existing [scratch database setup](hub-commit.md#run). Run the suites serially, each on a fresh disposable database on Mac ([runtime diagnosis](podman-exec.md)):

```sh
node --check prototypes/sync-safety/scan-incoming.mjs
node --check prototypes/sync-safety/incoming-journal.mjs
python3 -B -c "import ast; ast.parse(open('prototypes/sync-safety/incoming-journal.py').read())"
node prototypes/sync-safety/scan-incoming.mjs     # expect PASS 30 bounded scan-incoming groups
node prototypes/sync-safety/incoming-journal.mjs  # expect PASS 41 (adapted to the multi-request outbox)
```

Covered: ordinary in-place/atomic edits and deduplicated idle ticks; SIGKILL at `hub-commit`, `outcome-recorded`, `settled` and `archived` with a newer save; waiting-owner structural drift; repeated B/C saves after a known conflict (one candidate each, deduplicated); valid `__proto__`/`constructor`/`toString` owners through create/edit/pull/delete, and an unhealthy `__proto__` owner blocking deletion; capture/publication SIGKILL; a conflict with a retained later save beside disjoint outgoing/incoming progress; real create/removal/external move/case-only rename; a conflicted cross-owner move (unchanged: no repeat, no poisoning; changed: both sides kept); the multi-owner and recursive bulk guard with changed approval; journal interruption at `held-one`, `published-one` and `published`; dirty `planned` cancellation; an accepted receipt followed by a remote move of the same entry; a held-original late write; and root, configuration, baseline, `.git`, symlink, unreadable, incomplete and changing scans.

## Stationary-file changes to historical groups

With the [stationary-file path](stationary-files.md), content-only pulls report file-path labels (`Alpha/a.md`, `Project/note.md`, `constructor/c.md`). The known-conflict group now expects the same-owner sibling `Alpha/Sub/deep.md` to install while `Alpha/a.md` stays `fenced`, and the next tick to stay idle. The dirty pre-displacement cancellation group adds an incoming Alpha create so that it still exercises a structural journal; a harness `create` helper was added for this. Its file-journal counterpart is in the database-free harness. The group count stays **30**; the parent's Linux Postgres rerun passed, exit **0** ([evidence](stationary-files.md#verification)). Mac remains deferred.

## Verification

These recorded results describe checkpoint `5110506`, before the stationary-file adaptation. See [stationary-file verification](stationary-files.md#verification) for the current reruns.

**Initial Linux run (parent, superseded):** Node 24.20.0, Linux 6.18.36, PostgreSQL 18.4. The 25-group initial suite and the 41 adapted incoming-journal groups both passed, exit 0. Independent review then blocked the change on two valid P1 findings:

1. After a known conflict, stable later saves were never retained. The initial suite asserted that non-capture on purpose.
2. Plain-object tables let an owner named `__proto__` bypass the `incomplete-coverage` stop. Names like `constructor` crashed derivation.

The parent reproduced both findings plus the healthy-name crash with a database-free script, each exiting 1. The correction replaces the non-capture assertion with retention and deduplication checks, and adds the special-name groups. On Node 24.20.0 the parent's three database-free red cases now pass.

**Corrected Linux run: PASS.** [Recorded output](scan-incoming-linux.txt) contains all **30 integration groups** and **41 incoming-journal regression groups**, each command exit **0**, run serially in the parent's disposable database. Runtime: Node **24.20.0**, Python **3.13.15**, PostgreSQL **18.4**, Linux **6.18.36**, database `fsync=on` and `synchronous_commit=on`. The tested source digests were checked again after execution. The same independent reviewer inspected both fixes and their surrounding behavior, found no remaining issues and returned **OK with notes**; this was source review, not independent runtime execution.

**Mac verification is DEFERRED by the owner.** SSH to `cyan-macbook` timed out (exit **255**), and the owner explicitly chose to skip that gate for now. This checkpoint is Linux-verified only; no native Mac run of the corrected source is claimed. A future Mac check should run both suites against matching source, each with a fresh disposable database. No retry shim, VM restart or host settings change was attempted.

Node 24 syntax checks, Python AST and the three parent-run targeted regression checks passed. Older directory, subtree, fallback and cycle suites do not import the changed files and were not rerun in this phase. The Linux `probe` schema and synthetic replica/harness trees were verified absent; the owned database container was stopped. No Mac resources were created. The owner-approved checkpoint defers, rather than satisfies, the cross-host gate.

[Negative evidence](scan-incoming-negative.txt): with the HEAD `2084bd1` worker, a queued multi-request outbox record did not fence its owner (`gamma: completed`), and `observe` did not exist. The changed worker fences it. Apart from the review-driven fixes above, the Postgres harness assertions were written alongside the implementation, not red-first.
