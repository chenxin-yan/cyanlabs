# THROWAWAY — isolated incoming known-ID regular-file moves

This extends the [stationary-file journal](stationary-files.md), [isolated creation](file-create.md) and [isolated deletion](file-delete.md). It is not a new queue or installer. The question: can the replica deliver a hub-accepted move of one regular file with a known ID, changing only that file's source and destination names? Directories and siblings must keep their inodes and bytes, and independent dirty or conflicted siblings must not block delivery. **This is a candidate mechanism only, not a selected Sync protocol.** Canonical semantics are in main's ADR-0004. This is throwaway evidence for issue 26.

## Mechanism

- **Identity.** A move is recognized only from the baseline and snapshot records for the same ID (`moved()` in [incoming-journal.py](incoming-journal.py)). It is never inferred from equal bytes or paths. Local scans are unchanged: an external move is still a conditional create plus remove with fresh identities.
- **Eligibility.** The move must meet all of these conditions:
  - The ID is a live regular file in both baseline and snapshot, with the same key set.
  - Only `parent`/`name` change (a real change, including case-only), and `place` advances by exactly **+1**, as in `directory-safety.mjs::decide(move)`. Content, hash, kind, liveness and any extra fields are unchanged.
  - Both the original source ancestry and the final destination ancestry, **including root**, are live directories identical between baseline and snapshot.

  Anything else stays whole-owner, as before: a mixed move+edit, a skipped or missing placement advance, a kind change, a new/moved/deleted ancestor, a changed root record, resurrection or a directory move.
- **Split.** A component splits into file operations only if **every** changed entry is an eligible stationary edit, create, delete or move. The per-operation case-fold claim sets must also be disjoint across IDs (`claims()`): a move claims its source and destination, and a case-only move's two spellings count as one claim. The following stay one coupled whole-owner component: swaps, chains, a deletion whose path a move reuses, a creation at a vacated source and a move into another move's vacated source. The whole live namespace of the component, including unchanged siblings, is validated before any split. Tombstone-wide validation still happens before any recovery.
- **Planning** (`plan_file`). The worker takes no-follow pinned walks to **both** parents. The source must be the sole exact case-fold name, a no-follow regular file with the baseline digest. Otherwise the result is `pending-local`, or `unsupported-kind` for a symlink. The destination must be absent: any kind, equal bytes, an alias or a hard link counts as an occupant and returns `occupied`. The one exception is the move's own exact source spelling in the same pinned parent during a case-only rename. Verified private hub bytes are staged as `staged/<destination-name>`.
- **Journal.** The existing per-file journal gains `source` (original path) and `source_pins` (source physical pins). `path`/`pins` stay the destination's. The journal also records:
  - `keys`: both owners;
  - `ancestors`: the union of both logical ancestries;
  - `before`/`after`: only the moved entry;
  - `old`: the retained inode and digest under the source basename;
  - `new`: the staged inode;
  - `old_roots: [source-name]`, `new_roots: [destination-name]`.

  The phases are the existing ones: `planned` → `held` → `published` → baseline merge → `complete`.
  - **Before displacement:** both pins, the source target and destination absence are rechecked. Any divergence with nothing displaced becomes durably `cancelled` before the reservation is released.
  - **Displacement:** a native exclusive rename moves the actual original into `held/<source-name>`. The source parent and `held/` are flushed. The original is never renamed directly to the destination or replaced by a copy.
  - **Publication:** both pins are rechecked. The held identity and content must match, and no case-fold name may exist at the destination. The staged inode is then published with native no-clobber rename. The live destination is independent of the held inode, never a hard-link alias. Recovery recognizes only this journal's exact staged inode; equal bytes are never adopted (`missing-staged-review` / `occupied`).
  - **Before the first acknowledgement:** both ancestries are re-pinned, and the destination identity and sole spelling are checked. The source must be absent, allowing only a case-only move's own published spelling. The original's held identity and content are checked again. The source parent, `held/`, the destination parent and `staged/` are flushed. A recreated source, even with equal bytes, or an alias survives and stops delivery as `occupied`. A held change pins the operation as `changed-held-review` or `held-identity-review`.
- **Baseline and receipts.** The touched-baseline guard now checks **both** endpoint names against other baseline-live IDs, so even a physically absent baseline-owned name is not free. It also checks the captured logical ancestors and before/after values only. `finish` merges only the moved entry. Once merged, completion and replay leave later source recreations and destination edits, deletions or replacements intact. A newer snapshot cannot rewrite the captured intent.
- **Fences and reservations.** Queued requests, outcomes and bytes are unchanged. The following fence a move:
  - edit-only requests naming the moved ID;
  - before/after-claimed case-fold paths at either endpoint;
  - structural or ambiguous requests on either coupled owner.

  An unfinished move journal reserves its ID and **both** endpoint paths across IDs. It also guards both owners against whole-owner delivery, while disjoint file operations in either owner still progress. `busy()` reports both owners, so live scans (`freeze`/`observe`) return `journal-reserved`. The source's displaced absence and the destination's publication therefore never become an outgoing delete or create.
- **Collector.** The existing collector captures a late write through a retained descriptor once, keeping its exact bytes. The request is `edit` on the known ID at the **pre-install** content version. A pure move does not change the content revision, so real Postgres accepts that capture at the ID's new hub path. An intervening hub content edit makes it `stale-content`, preserving the candidate. There is no rebase or resurrection. After completion, a new local file at the old source is a conditional creation with a fresh ID.

## Runnable coverage

The database-free harnesses use synthetic hub snapshots and objects on Linux (Node **24.20.0**, Python **3.13.15**); no database, container or network is involved:

```sh
N=/nix/store/v6wsd9nyglmwh32yn7w8z11dq9cksg4m-nodejs-24.20.0/bin/node
$N prototypes/sync-safety/file-move.mjs             # 163 groups
$N prototypes/sync-safety/tombstone-validation.mjs  # 28, unchanged
$N prototypes/sync-safety/file-delete.mjs           # 91, unchanged
$N prototypes/sync-safety/file-create.mjs           # 82, one case retargeted (below)
$N prototypes/sync-safety/stationary-files.mjs      # 38, unchanged
```

`file-move.mjs` runs every group and names each failure. It covers:

- nested cross-owner, same-parent, nested↔top-level, top-level rename, case-only (nested and top-level), binary and empty moves. Each asserts full Atlas inode/byte preservation apart from the two names, the retained original inode, a non-aliased destination, the journal shape and replay;
- mixed disjoint moves, case-only moves, creates, edits and deletes beside dirty, untracked, `.git` and symlink siblings;
- separate IDs with identical bytes;
- dirty, missing, directory, symlink, alias, case-renamed and already-moved-locally sources;
- equal, other, directory, symlink, alias and hard-link destination occupants;
- case-only self-overlap versus coexisting and hard-link aliases;
- unknown, conflicted and accepted edit requests, source/destination claim fences, and structural fences on either owner;
- 16 ineligible or overlapping transitions, including swap, chain, delete-reuse, create-at-source, move-into-vacated-source, changed root, resurrection and directory move. The overlapping ones are then delivered as whole-owner;
- eight SIGKILL boundaries (`staged` … `complete`) for both cross-owner and case-only moves, with replay of recreation, save and deletion;
- source recreation or alias after displacement at four phases for both variants;
- five pre-displacement cancellations;
- a no-clobber publication race, equal bytes at publish, missing staging, and a replaced publication;
- held write, missing and replaced before acknowledgement at `held`, `published-one` and `published`;
- retained-descriptor capture, and missing/replaced held originals after completion;
- 32 source/destination ancestry faults (missing, symlink, alias, replaced/file) across four phases;
- source and destination logical-ancestor drift;
- baseline, root and configuration loss or drift, including the baseline namespace at either endpoint;
- cross-ID endpoint and identity reservations while disjoint files progress;
- real `freeze` at four phases;
- source recreation plus destination save/delete/replacement after the baseline merge but before the completion receipt, for cross-owner and case-only moves (parent-added group);
- unchanged intent under a later head;
- Linux `/proc/self/fd` fsync instrumentation for SIGKILL inside native displacement and inside native publication;
- namespace rejection.

**Writer red:** against unchanged `a3e9c84`, `file-move.mjs` exited **1** with 142 failing and 19 passing groups. The 19 were the conservative-fallback and namespace-rejection groups, which must already hold. Eleven mutants of the worker, each run on a scratch copy and not committed, were tried after implementation. Ten exited 1: claims limited to the destination; no pre-acknowledgement source-absence check; no pre-plan destination check; no source re-pin before acknowledgement; no move ancestry check (caught only by the changed-root case); no pre-acknowledgement held recheck; no case-only exception; no placement check; a single owner key; and no source-side baseline namespace check. One mutant **survived**: dropping the source path from active-journal `pinned_paths`. No reachable snapshot was found that separates it. Another ID at a live journal's source path must either collide with the moved ID in the validated snapshot namespace, or overlap the moved ID's own claim and fall to guarded whole-owner delivery. The reservation is retained as defence in depth, as the contract requires.

**Prepared, not run by the writer:** the real-Postgres groups in `incoming-journal.mjs` cover a move beside a dirty sibling with a retained descriptor, then a late edit at the original revision. The edit is either accepted at the moved hub path, or `stale-content` after an intervening hub edit, with its exact bytes preserved. That brings the file to 44 groups. The historical label changes below affect the `incoming-journal.mjs` and `scan-incoming.mjs` (30) DB suites. Only the parent executes DB checks; the final results follow.

## Parent verification

[Linux evidence](file-move-linux.txt): **163 move + 28 tombstone + 91 deletion + 82 creation + 38 stationary + 44 incoming + 30 scan groups**, each command exit **0** (**476 groups**). Database suites ran serially against fresh disposable PostgreSQL **18.4**, `fsync=on`, `synchronous_commit=on`, Linux **6.18.36**, Node **24.20.0**, Python **3.13.15**. Both new real-Postgres outcomes passed: the original-revision late edit is accepted at the moved path, or conflicts after an intervening edit without losing the captured bytes.

[Negative evidence](file-move-negative.txt) records all four independent parent probes failing on `a3e9c84` and passing unchanged here: cross-owner inode preservation, independent dirty siblings, a known-conflict sibling and case-only rename. The parent added a timing group that changes both endpoints after baseline merge but before receipt completion; a scratch-copy mutant removing the baseline-already-merged guard exited **1**, failing exactly that group. The unmodified worker passed. The writer's earlier **162-group** pass and ten detected/one surviving mutants above are separate evidence; those writer mutants were not rerun by the parent.

Fresh independent source review found no issues (**OK with notes**); it executed no tests. The parent inspected the implementation, historical assertion adjustments and prepared DB checks, then added the receipt-timing test without changing runtime implementation. Runtime-source hashes matched before/after acceptance. Node syntax, Python AST, changed Markdown local links, whitespace/NUL and Git diff checks passed. Older unchanged directory/subtree/fallback/cycle suites were not rerun. Owned scratch schema and synthetic trees were verified absent; the disposable database was stopped. Main/accepted ADRs, dependencies and host settings were unchanged.

**Mac remains owner-deferred.** Historical Mac passes do not certify this source. Future native checks require latest matching source, fresh disposable databases, case-sensitive alias fixtures and Darwin equivalents for the Linux fsync instrumentation.

## Historical harness adjustments

- `file-create.mjs`: the structural `move` case (`a` → `beta`, place +1, beside a dirty `a.md`) is a pure known-ID file move, so it now correctly takes this seam. It is retargeted as `directory-move` (`sub` → `beta`), a real directory structure. The whole-owner `alpha,beta` label, `pending-local` preservation, inode, no-journal and completion assertions are kept, plus an added `!Beta/Sub` check. The group count stays **82**.
- `incoming-journal.mjs`: the same-entry settlement case (`move(a, beta, moved.md)`) now expects `{ 'Beta/moved.md': 'completed' }` and a file journal whose `source` is `Alpha/a.md`, instead of `alpha,beta`. All assertions of no false local acknowledgement after outgoing content settlement are unchanged. In the case-only `B.md`/`A.md` step, labels become `Beta/B.md`/`Alpha/A.md`; convergence is unchanged. Folder-move groups are unchanged.
- `scan-incoming.mjs`: the recovered accepted scan edit followed by a remote move of the same entry now expects `{ 'Beta/moved.md': 'completed' }`. Its no-acknowledgement and convergence assertions are unchanged.

## Deliberate ceilings

- One serialized worker, tiny ASCII names, case-sensitive Linux fixtures, and same-filesystem native rename.
- Check/walk/rename is not atomic against concurrent replacement of either target or ancestry. There is no atomic claim against an external writer racing the two parents.
- Identities are `(dev, ino)`. A published inode deleted and its number reused by an equal-byte replacement before acknowledgement would be indistinguishable. The harness avoids this by keeping the replaced inode alive. The ceiling is shared with the existing create/edit publication recovery.
- There is no permanent identity index. A plan cancelled because its source was replaced by equal bytes can be re-planned against the replacement.
- Live-scan reservation is owner-wide.
- Held originals, journals and staging leftovers are kept forever; there is no GC or retirement.
- SIGKILL and fsync-call instrumentation are process-crash checks, not power-loss proof.
- Out of scope: directory moves, fine-grained directory installation, a generic move graph, guessed external identity, a full cursor, a daemon, resolution UI and live Git relocation.
- **Mac remains owner-deferred; no Mac result is claimed.**
