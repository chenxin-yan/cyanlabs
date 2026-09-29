# THROWAWAY — isolated incoming regular-file deletion

Extends the [stationary-file journal](stationary-files.md) and [isolated creation](file-create.md), not a new queue or installer. Can a hub-accepted deletion of one regular file under unchanged existing ancestry remove only that live name, retaining the actual original inode, without replacing an ancestor or blocking on independent dirty/conflicted siblings? **Candidate mechanism only; not a selected Sync protocol.** Canonical semantics: main's ADR-0004.

## Mechanism

- **Eligibility** (`deletion()` in [incoming-journal.py](incoming-journal.py)): the baseline entry is a live regular file, and the snapshot holds an explicit tombstone for the same ID. Only `deleted` (now `true`) and `place` (exactly **+1**) differ; parent, name, kind, content, hash and all other fields are unchanged. This matches `directory-safety.mjs::decide(delete)`. Every logical ancestor, including root, must be a live directory identical in baseline and snapshot. A missing record, a moved/edited/kind-changed tombstone, a placement skip, a tombstone without placement advance, or a tombstoned ancestor (directory deletion) is ineligible. A structurally malformed tombstone, such as one with a dangling parent, is not merely ineligible: [tombstone validation](tombstone-validation.md) rejects the whole snapshot first.
- **Split:** a component goes per-file only if **every** changed entry is an eligible stationary edit, creation or deletion **and** their case-folded paths are distinct. A deletion plus another ID at the same path or its alias stays one whole-owner component. Moves, directory changes, resurrection and unsafe mixtures stay whole-owner. The live-namespace validation before splitting is unchanged, and `plan_file` also validates the tombstone's spelling, kind, digest and live ancestry.
- **Planning:** a pinned no-follow ancestry walk is followed by a `target()` check. The target must be the sole case-fold name, a regular file and match the baseline digest. Dirty or missing targets return `pending-local`, as do directories, aliases and case-renamed targets. Symlinks return `unsupported-kind`, and ancestry faults `ancestor-review`. Nothing is staged. The journal keeps the original entry (`before`), tombstone (`after`), path, physical `pins`, logical `ancestors`, and the retained inode/digest (`old`). `new` is `{}` and `new_roots` is `[]`.
- **Journal phases** reuse the existing names: `planned` → `held` (the native exclusive rename displaces the original into `held/<name>`) → `published` (local absence verified) → baseline merge → `complete`.
  - Before displacement, pins plus exact identity, digest and aliases are checked again. A changed source with nothing displaced becomes durably `cancelled`.
  - After displacement, recovery uses only the same retained inode. A different held inode returns `held-identity-review`, and a missing or changed one `changed-held-review`. A recreated source is never taken as a second occupant.
  - Before acknowledgement, the pinned ancestry, absence of the name and its aliases, and retained identity/content are rechecked. A recreated source survives and returns `occupied`, even with equal bytes. A changed held original pins the operation and its evidence.
  - A SIGKILL inside native displacement, before its parent fsyncs, recovers from `planned`. Recovery flushes the source parent and `held/` before recording `held`.
- **Baseline and receipts:** the shared touched-baseline guard applies: pinned ancestors, no other baseline-live name at that path, and before/after values only. `finish` merges only the tombstone, never sibling or global coverage. Once merged, completion and replay leave later saves, deletions and recreations alone. New hub snapshots cannot rewrite the journal's intent.
- **Collector:** after completion, the existing collector captures a late write through a still-open descriptor once. The capture keeps its exact bytes, stable request ID `op:entry:digest` and the **pre-install** content version. Real Postgres rejects it as `entry-deleted` (the focused group in `incoming-journal.mjs`); it is not resurrected or rebased. A missing or replaced held original returns `held-review` without fabricating a capture.
- **Fences:** existing sets are reused unchanged.
  - Queued edit-only records reserve all their explicit IDs and claimed case-fold paths, whether their outcome is unknown, conflicted or accepted-but-unsettled. Structural or ambiguous records fence whole owners.
  - An active deletion journal reserves its ID and path across different IDs. Disjoint files progress, and a same-path replacement stays one whole-owner component, fenced by the active journal.
  - Live scans reserve the owner while file work is unfinished, so displaced absence is never an outgoing deletion. A later local file at that path is a conditional create with a fresh ID. The scan-side aggregate deletion guard is untouched, because incoming delivery does not enter the outbox.

## Runnable coverage

Parent and writer ran these locally on Linux (Node **24.20.0**, Python **3.13.15**). These three harnesses use synthetic hub snapshots/objects only, with no DB, container or network:

```sh
N=/nix/store/v6wsd9nyglmwh32yn7w8z11dq9cksg4m-nodejs-24.20.0/bin/node
$N prototypes/sync-safety/file-delete.mjs       # 91 groups
$N prototypes/sync-safety/file-create.mjs       # 82 groups, unchanged
$N prototypes/sync-safety/stationary-files.mjs  # 38 groups, unchanged
```

`file-delete.mjs` covers:

- nested, top-level, binary and empty originals with retained inodes;
- mixed disjoint deletes, creates and edits beside dirty, untracked, `.git` and symlink siblings;
- dirty, missing, directory, symlink, alias and case-renamed targets;
- unknown, conflicted and accepted edit requests, plus claimed-path and structural queue fences;
- seven SIGKILL boundaries (`staged`, `planned`, `held-one`, `held`, `published`, `baseline`, `complete`) with replay of recreation, save and deletion;
- equal-byte and alias recreation after displacement;
- durable cancellation;
- held originals changed, missing or replaced before acknowledgement, plus retained-descriptor capture and missing/replaced held originals after completion;
- ancestor missing/symlink/alias/top-alias/file/replaced cases before plan and at each phase;
- logical-ancestor, touched-entry and namespace baseline drift, and lost baseline, root and configuration;
- ten ineligible or malformed transitions (the malformed dangling parent is now an explicit rejection; see [tombstone validation](tombstone-validation.md));
- path/identity reservations and same-path fallback;
- real `freeze` during and after deletion;
- unchanged captured intent under a later head;
- the Linux-only `/proc/self/fd` fsync instrumentation inside native displacement;
- namespace rejection.

`published-one` does not apply, because nothing is published.

**Writer red:** before editing the worker, `file-delete.mjs` exited **1** at its first group: `{ alpha: 'completed' }` instead of a per-file result, because the whole-owner path replaced `Alpha`. Five scratch-copy worker mutants each exited 1: dropping the path-overlap check, the recreated-source check, the placement +1 check, the pre-acknowledgement held recheck, or deletion eligibility. These copies were not committed.

## Parent verification

[Parent Linux evidence](file-delete-linux.txt): **91 deletion + 82 creation + 38 stationary + 42 incoming-journal + 30 scan-incoming groups**, each command exit **0**. The 42 incoming groups include the real deletion/late-write/`entry-deleted` scenario; no previous assertions were removed or weakened. Database suites ran serially against a fresh disposable PostgreSQL **18.4** instance, `fsync=on` and `synchronous_commit=on`, on Linux **6.18.36**. Tested runtime-source hashes matched before and after acceptance.

[Parent negative evidence](file-delete-negative.txt) preserves expected failures on `18c795a`: parent replacement, dirty-sibling blocking and known-conflict-sibling blocking. All three probes passed **unchanged** after implementation; the writer did not read, edit or execute them. The five mutant results above are writer-reported, not parent reruns.

Fresh independent source review found **no issues**, verdict **OK with notes**; it performed no runtime checks. Parent Node syntax, Python AST, changed Markdown local-link, whitespace/NUL and Git diff checks passed. Older unchanged directory/subtree/fallback/cycle suites were not rerun. Scratch schema and synthetic trees were verified absent; the owned disposable database was stopped. Main and accepted ADRs were untouched; no dependencies or host settings changed.

Mac remains explicitly deferred. Future native checks need matching latest source and fresh disposable databases, case-sensitive alias fixtures, and a Darwin equivalent for Linux `/proc/self/fd` instrumentation. Historical Mac passes do not certify this source.

## Historical harness adjustments

At the isolated-deletion checkpoint, no existing assertion changed. `incoming-journal.mjs` group 1's `remove('top')` takes the per-file path; its `top.md` label and `held/top.md` read were already compatible. `file-create.mjs`'s structural `delete` case uses `{ deleted: true }` without advancing placement. It therefore stays whole-owner as an ineligible isolated-deletion transition, which is what it asserts. Existing nonempty-owner deletion groups remain.

The later [tombstone-validation fix](tombstone-validation.md#historical-harness-adjustment) changed this harness's `dangling-parent` expectation from whole-owner `pending-local` to explicit `unsupported-tree` rejection. Its no-mutation assertions were kept, and the group count is still 91.

## Deliberate ceilings

- One serialized worker, tiny ASCII names, case-sensitive Linux fixtures and same-filesystem native rename.
- Check/walk/rename is not atomic against concurrent replacement of the target or ancestry. A target swapped between the last check and the rename would be held and then stop at `changed-held-review`.
- A plan cancelled because its source was replaced by equal bytes can be re-planned against the replacement, because there is no permanent identity index.
- Structurally valid but ineligible tombstones fall to the whole-owner path. Since the [tombstone-validation fix](tombstone-validation.md), malformed tombstones are rejected before recovery or planning; the earlier permissive behavior is retained only in the historical evidence above.
- Live-scan reservation is owner-wide.
- Held originals, journals and staging leftovers are kept forever: no retirement/GC.
- SIGKILL and fsync-call instrumentation are not power-loss proof.
- Accepted uncaptured-editor race limits still apply.
- Out of scope: directory deletion isolation, moves, resurrection, Unicode, daemon or cursor.
- **Mac remains owner-deferred; no Mac result is claimed.**
