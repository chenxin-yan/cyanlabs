# THROWAWAY — whole-owner tombstone validation

Fixes a gap in the [incoming journal](incoming-journal.md) found while preparing [isolated deletion](file-delete.md): `pull()` type-checked every record but validated only **live** entries, per changed component. A malformed tombstone that was not an eligible isolated deletion (for example a live file tombstoned with `parent: 'missing'`) went down the whole-owner path. Its after-value was copied into the journal, the owner was replaced, and `finish()` merged the malformed record into the baseline. **Candidate mechanism only; not a selected Sync protocol.** Canonical semantics: main's ADR-0004.

## Mechanism

- **Tombstones are historical records, not namespace occupants.** Checks are split in [incoming-journal.py](incoming-journal.py):
  - `record()` checks one record's portable ASCII spelling and exclusions (`unsupported-name`), and its supported kind and file digest (`unsupported-kind`). Live validation (`validate()`) now calls it too.
  - `ancestors(tree, i, historical=True)` requires every ancestor to exist and be a directory, with no cycle, up to the live root (`unsupported-tree`). A historical ancestor may be a deleted directory, but a live ancestor may not itself have a deleted ancestor. With the default `historical=False`, live ancestry stays unchanged.
  - `history()` joins the two. It does no sibling check: several tombstones can share a name, and a live new ID can reuse a tombstone's exact or case-fold name. Live entries keep live ancestry and case-fold sibling uniqueness.
- **Input boundary:** straight after the existing type check, `pull()` runs `history()` over **every** tombstone in the snapshot. That includes tombstones that no changed entry, live owner or component would reach. Any failure returns `{'*': reason}` before a journal resumes, a new journal or stage is created, a file moves, or the baseline changes. This matches how the type check already rejects the whole snapshot.
- **Structure is not eligibility.** A tombstone can be valid yet still ineligible for isolated deletion. Examples are skipped placement, a move or edit followed by deletion, or a final parent that the hub created, moved or deleted between snapshots. These still take whole-owner delivery. There is no before == after parent rule and no requirement that historical bytes exist.
- **Durable recovery context:** `plan()` records `history` in the whole-owner journal. For each captured tombstone, this is the ancestry validated from the snapshot. It matters because the baseline may never have held a parent that the hub created and deleted in between.
- **Recovery boundary:** `touched_baseline()` runs first in both `advance()` and `advance_file()`, before any displacement, publication or baseline acknowledgement. It re-runs `history()` on the journal's captured tombstone after-values, using only journal-captured evidence: before-values, file `ancestors`, whole-owner `history`, then after-values; `None` after-values are dropped. Neither the current baseline nor a newly supplied snapshot can supply missing historical ancestry.
  - A journal written before this fix carries no `history`. If it also holds a malformed tombstone, or lacks the context to show one is valid, it stops with the validator's reason (for example `unsupported-tree`).
  - Its phase and bytes stay unchanged, it is not cancelled, and its owner stays fenced. Disjoint owners progress.
  - Nothing is rebased, repaired or invented. A baseline that an older bug already merged is left as it is for review. Completed journals are never replayed.

## Runnable coverage

Linux, Node **24.20.0**, Python **3.13.15**. Synthetic hub snapshots and objects only; no DB, container or network:

```sh
N=/nix/store/v6wsd9nyglmwh32yn7w8z11dq9cksg4m-nodejs-24.20.0/bin/node
$N prototypes/sync-safety/tombstone-validation.mjs  # 28 groups
```

[tombstone-validation.mjs](tombstone-validation.mjs) drives the real `pull` worker. Each group asserts the result plus an unchanged Atlas path/inode/bytes listing, baseline, and journal set or bytes. It covers:

- The clean case: a live file tombstoned under a dangling parent.
- Fifteen historical records that no live component reaches, each beside a disjoint edit that must wait:
  - dangling, file, tombstoned-file, self-cycle, two-cycle and live-under-deleted ancestry;
  - unsafe, dot and `.git` names;
  - unknown or numeric kind, and a bad or missing digest;
  - numeric name and missing field, which the existing type check rejects without a crash.
- A malformed snapshot sent while a valid whole-owner journal is `held`. Nothing is published; the valid snapshot then completes it.
- A journal at `planned`, `held`, `published` or post-`baseline` that carries a captured malformed tombstone. The fixture models the pre-fix capture by injecting that tombstone as the journal's after-value, and in the baseline for the last case. Under a now-valid snapshot it stops, stays unrebased and unacknowledged, and a disjoint edit still completes.
- A history-less malformed legacy journal remains stopped across two pulls even when disjoint delivery adds its formerly missing parent to the baseline.
- Whole-folder deletion with deleted-directory ancestry. A later snapshot then adds a new directory reusing the name `Sub`, a file `DEEP.md` under it, and a new `TOP.md` beside the tombstoned `top.md`.
- Skipped move/edit/delete metadata, including a parent created then deleted and a cross-owner parent. This runs directly and after SIGKILL at `planned`, `held`, `published` and `baseline`.

**Writer red:** before the worker was changed, the harness exited **1** with 24 failing groups. The clean case returned `{ alpha: 'completed' }`. Historical records let `Beta/b.md` complete (`live-under-deleted` returned `beta: 'unsupported-tree'`, not a snapshot rejection). The pending-journal case completed. All four injected journals completed. The five skipped-metadata groups failed only because `history` was absent. `numeric-name`, `missing-field` and the name-reuse group already passed. The writer's initial implementation exited **0** with 27 groups. Independent review then found that mutable baseline ancestry could rehabilitate malformed legacy intent. The parent added a two-pull regression, reproduced that failure, and removed baseline context from recovery validation; final parent gates and focused re-review are recorded separately.

Four scratch-copy worker mutants also exited **1**, and none was committed:

| Mutant | Groups that failed |
| --- | --- |
| No `history` in recovery context | the five skipped-metadata groups |
| Allow a live directory beneath a deleted ancestor | `live-under-deleted` |
| No input check | 15 groups |
| No recovery check | the four injected-journal groups |

Writer regressions: `file-delete.mjs` **91**, `file-create.mjs` **82** and `stationary-files.mjs` **38** groups, each exit **0**. Node `--check` passed for both changed harnesses, and the Python AST parse passed. The writer did not run DB suites (`incoming-journal.mjs`, `scan-incoming.mjs`). These writer results and mutants preceded the parent's recovery-context correction; they are not substitutes for the final acceptance below.

## Parent verification

[Corrected Linux evidence](tombstone-validation-linux.txt): **28 tombstone + 91 deletion + 82 creation + 38 stationary + 42 incoming + 30 scan groups**, each command exit **0**. Database suites ran serially on a fresh disposable PostgreSQL **18.4** instance with `fsync=on` and `synchronous_commit=on`, Linux **6.18.36**, Node **24.20.0**, Python **3.13.15**. Runtime-source hashes matched before and after execution.

[Negative evidence](tombstone-validation-negative.txt) preserves the independent parent probe's failure on `6174d18` and unchanged success after the fix, plus the review-discovered two-pull failure and corrected success. The parent also generated an actual malformed `planned` journal with the frozen `6174d18` worker, without injecting journal edits, and verified that both corrected pulls leave it stopped even after disjoint delivery supplies its missing parent. Frozen Python sources were checked byte-for-byte against that commit.

Independent source review identified the mutable-baseline recovery hole; focused re-review found no remaining code-behavior issues (**OK with notes**). Its remaining stale-documentation finding was corrected. Neither review executed runtime checks. Parent Node syntax, Python AST, changed Markdown local links, whitespace/NUL and Git diff checks passed. Older unchanged directory/subtree/fallback/cycle suites were not rerun. Scratch schema and synthetic trees were verified absent; the owned database was stopped. Main and accepted ADRs were untouched; no dependencies or host settings changed.

**Mac remains owner-deferred.** Historical Mac results do not certify this source. Future checks require matching latest source, fresh disposable databases, case-sensitive alias fixtures and Darwin equivalents for the creation/deletion harnesses' Linux fsync instrumentation.

## Historical harness adjustment

`file-delete.mjs`'s `dangling-parent` case previously expected the permissive whole-owner `{ alpha: 'pending-local' }`. It now expects `{ '*': 'unsupported-tree' }`, and its unchanged baseline, zero journals, intact `deep.md` and `Alpha` inode assertions all remain. The other nine ineligible transitions are structurally valid, so they keep their conservative whole-owner expectations unchanged.

## Deliberate ceilings

- Rejection is snapshot-wide (`'*'`), like the existing type check. A malformed tombstone may have no derivable owner, so disjoint owners wait for a corrected snapshot.
- `finish()` still merges only touched entries. A tombstone whose historical parent the baseline never held is therefore stored without that parent. Live-only baseline consumers do not follow tombstone ancestry, and journal `history` keeps recovery context.
- A pre-fix unfinished journal with malformed tombstones or insufficient captured ancestry stops for review; there is no automatic repair or cancel. In particular, legacy whole-owner deletion journals without captured root ancestry cannot borrow it from the current baseline, even if their tombstones otherwise look valid. A baseline or completed journal already corrupted by the old bug is not repaired. While the hub still serves that tombstone, every later pull stops at the input check.
- The existing missing-record and resurrection limitations are unchanged. Tiny ASCII names, one serialized worker, SIGKILL only. **Mac remains owner-deferred.**
