# THROWAWAY — isolated incoming regular-file creation

Extends the [stationary-file journal](stationary-files.md), not a new queue or installer. Can an incoming new file install below existing unchanged ancestry without replacing an ancestor or blocking on independent dirty/conflicted siblings? **Candidate mechanism only; not a selected Sync protocol.**

The later [isolated-file deletion extension](file-delete.md) also permits exact tombstones under unchanged ancestry. This document records the original creation seam and its checkpoint evidence.

## Mechanism

- A dependency-connected component splits only when **all** changed entries are stationary regular-file edits or genuinely new live regular files whose IDs are absent from the baseline and whose logical ancestors (including root) are unchanged. Top-level files qualify. New/moved folders, deletions, placement changes and resurrection remain whole-owner operations. Existing resurrection fallback can stop at `baseline-review`; this seam does not implement resurrection.
- Before splitting, validate the entire component's live snapshot namespace, including unchanged siblings. A baseline-owned name is not free merely because its physical file is missing. Malformed records, unsupported/excluded names, cycles and case-fold sibling collisions are rejected.
- The existing file journal stages verified bytes, records the destination path, physical ancestor pins and original logical ancestor records. A create has `before: {}`, `old: {}`, `old_roots: []`, and an empty held directory. It traverses `planned` → `held` without displacing anything, then uses the same native exclusive rename publication, touched-baseline merge and completion receipt. The collector safely ignores the empty held roots; no fictitious pre-install revision is made.
- A create requires observed absence, including case-fold aliases. An existing file (even identical bytes), directory or symlink is never adopted/replaced. An occupant arriving at native publication is rejected. Missing, replaced, symlinked or aliased pinned ancestry stops recovery, as does logical ancestor baseline drift or a newly baseline-owned destination name.
- Recovery verifies the staged inode, not byte equality. At `published` before baseline merge, it repeats the pinned walk and destination identity/alias checks. If the baseline merge already happened, completion does not touch newer saves, deletions or recreations. The current hub snapshot cannot rewrite the journal's captured intent.
- Frozen edit-only requests reserve every explicit operation/before/after identity **and their claimed paths**; unknown, conflicted and accepted-but-unsettled requests stay unchanged. Structural/ambiguous requests fence whole owners. Active file journals reserve their case-fold path across different entry IDs, while disjoint eligible files can progress. Existing live scans conservatively reserve the entire owner until file work completes.
- Root/configuration guards remain; missing/unreadable configuration now returns `config-review`. Baseline delivery merges only the new entry, never ancestor/sibling coverage or global generation.

## Runnable coverage

Linux, Node **24.20.0**, Python **3.13.15**; synthetic hub snapshots/objects only:

```sh
/nix/store/v6wsd9nyglmwh32yn7w8z11dq9cksg4m-nodejs-24.20.0/bin/node prototypes/sync-safety/file-create.mjs
/nix/store/v6wsd9nyglmwh32yn7w8z11dq9cksg4m-nodejs-24.20.0/bin/node prototypes/sync-safety/stationary-files.mjs
```

## Verification

Parent [Linux runs](file-create-linux.txt) passed **82 creation groups + 38 stationary groups + 41 incoming-journal groups + 30 scan-incoming groups**, each command exit **0**. The Postgres suites ran serially against a fresh disposable database. Runtime: Node **24.20.0**, Python **3.13.15**, PostgreSQL **18.4**, Linux **6.18.36**; `fsync=on`, `synchronous_commit=on`. Runtime-source digests matched before and after execution.

[Parent negative evidence](file-create-negative.txt) records three expected failures on `75af438`: replacing the parent inode, dirty-sibling blocking and conflicted-sibling blocking. All three probes passed unchanged after implementation; the writer neither edited nor executed them. The writer separately established an inode-preservation red before implementation and passed the 82 creation/38 stationary checks.

Fresh independent source review found **no issues**, verdict **OK with notes**. It was source-only, not independent runtime execution. Node syntax, Python AST, changed Markdown local links, whitespace/NUL and Git diff checks passed. Unchanged directory/subtree/fallback/cycle suites were not rerun. The scratch schema and synthetic trees were verified absent, and the owned database container was stopped. Main and accepted ADRs were untouched; no host settings or dependencies changed.

**Mac remains owner-deferred; no current Mac result is claimed.** A future native run must account for case-sensitive alias fixtures and the Linux-specific fsync instrumentation below, rather than claiming that Linux output verifies Darwin.

`file-create.mjs` covers nested/top-level/binary/empty creates, mixed stationary edits, ancestor/sibling inode preservation beside dirty/untracked/excluded/unsupported material; frozen requests/receipts/bytes and real-scan deduplication; preexisting/late occupants and aliases; no-follow ancestry and physical/logical drift before publication and across recovery; transfer/baseline/root/config guards; seven applicable SIGKILL boundaries; own-inode ambiguity and equal-byte replacements; completion replay and safe collection; path reservations across different IDs; real scans through publication gaps; unchanged captured intent against a later head; structural fallback and namespace rejection. One Linux-only `/proc/self/fd` instrumented recovery checks destination/staging fsync after SIGKILL inside native publication, before its parent flushes. `held-one` is inapplicable to creation because no original is displaced.

## Preserving earlier harness coverage

No groups are removed, and preservation assertions remain:

- `stationary-files.mjs` (38): three former `fresh.md` file triggers become explicit `Fresh` directory creates: edit-only request versus incoming structure; mixed structural component; active-file journal versus incoming structure. The successful creation assertion now checks a directory rather than file bytes; all old sibling/ancestor preservation and move checks remain.
- `incoming-journal.mjs` (41, parent DB gate): five trigger sites become explicit directory creates using the existing helper: dirty/new/missing descendant loop; late `.git` fault loop; uncertain outgoing outcome versus remote structure; retained unchanged-descendant capture; held-original-change case. The actual file/binary create integration remains unchanged. No assertions or groups are dropped.
- Later, at the [known-ID move checkpoint](file-move.md#historical-harness-adjustments), this harness's structural `move` case (a pure file move, now isolated) became a real `directory-move`, with the same whole-owner assertions.
- `scan-incoming.mjs` (30, parent DB gate): only the structural pre-displacement cancellation case changes its fresh-file trigger to a directory. Its local fixture helper now supports explicit directory creation like the incoming harness. Cancellation, subsequent capture/settlement and final convergence assertions remain intact.

## Deliberate ceilings

One serialized worker, tiny ASCII names, case-sensitive Linux fixtures, same-filesystem native rename. Physical pins begin at planning; there is no permanent filesystem identity index. Check/walk/rename/recheck is not atomic against external ancestry relocation or late case aliases; native exclusion reserves only the exact final name. Existing accepted uncaptured-editor race limits still apply. SIGKILL is not power-loss or arbitrary-syscall durability proof. Staged leftovers, journals and held originals remain indefinitely retained; no GC/reset/daemon, Unicode portability, directory/deletion/move isolation or new dependencies. Mac remains owner-deferred.
