# THROWAWAY — nonempty directory deletion and per-file retirement

Question: can a reviewed nonempty folder deletion preserve originals and late captured edits, recover from partial application, and finish without ever recursively removing live contents?

[This Python coordinator](directory-delete.py) joins the [native directory primitives](directory-apply.md) to the existing [snapshot retirement implementation](retirement.md). It uses two included files, one nested directory, private same-filesystem state and serialized fresh workers. **It is not hub admission, a complete subtree installer, or an owner-approved production protocol.**

The later [subtree lifecycle integration](subtree-lifecycle.md) supplies real hub admission and descendant conflict outcomes to this coordinator. The standalone experiment below remains a stand-in: its fixture now writes an explicit admitted generation and per-leaf content versions, while the worker refuses missing admission and limits scanning to `Project` so unrelated Atlas entries are untouched.

## Candidate ordering

1. Require the original reviewed baseline and complete identity/content manifest. Reject observed local divergence, extra children, unsupported kinds, missing/replaced root/state, pending work and recovery pins. The fixture's baseline is generation **7** and its deletion result is **8**; these are local stand-ins, not real acknowledged hub revisions.
2. Before mutation, durably journal both leaves' original bytes, paths, identities and original preconditions. Tiny fixture bytes are inline base64; this is not a bounded-memory production staging design. The retained originals are mutable; these recorded bytes are not.
3. Persist each leaf's displacement intent, move it to its own private `state/file-N/held` using the already-checked native exclusive rename, and record its identity/completion. Retry recognizes that same original; a recreated source is not displaced a second time. Recheck the remaining reviewed tree before moving another leaf.
4. Persist directory-removal intent and call **only `rmdir`**, deepest first. Recover a missing directory only when its removal intent exists. No worker uses recursive removal, and no absent-path inference constructs a new deletion proposal.
5. After all reviewed entries are applied, durably apply the comparison baseline and record local completion/time. Collector calls remain fenced through both steps, including the crash window after the baseline write. Grace starts at the durable whole-operation completion time, not the first leaf's displacement.
6. Reuse `retirement.mjs` to seed each original's baseline snapshot, observe/capture later bytes, reset that leaf's grace on a changed durable capture, and revalidate before unlink. Its small extracted `retain` initializer now accepts completed installation or deletion; the existing `install` path calls it too. No placeholder incoming file or fake installation is manufactured.
7. Import changed snapshots into a separate frozen local outbox, keyed by operation + leaf + capture ID, with the **pre-delete entry content version** (the standalone fixture uses the same number as its initial baseline). A crash before outbox handoff leaves the snapshot ledger and outer intent sufficient to retry the same candidate; neither a newer capture nor the deletion baseline rewrites an earlier proposal.

The outbox is a local stand-in. This standalone harness exercises no network submission, real hub conflict, accepted folder tombstone, resolution, descendant revision allocation or Notes feed. The later subtree integration covers real subtree admission and conflict receipts, not every remaining protocol gate.

## Exclusions and partial application

Known `.git` (file or directory), `.DS_Store` and `._*` names conservatively stop before displacement. The shared inventory's deletion mode rejects these names before reading or traversing them. This fixed fixture predicate is **not** the complete configurable exclusion or AppleDouble-detection policy.

A new excluded child, new included child or changed remaining leaf discovered after the first displacement stops further work. If `.git` appears after the last emptiness check, `rmdir` itself refuses; Git bytes remain at their original location. The folder is **partially applied, not successfully delivered**: baseline stays old, the remaining tree stays live and all displaced originals remain pinned. The retained path is `state/file-N/held`, paired with its original path/bytes in `intent.json`.

There is no automatic rollback, automatic Git repair, automatic deletion of excluded contents, or newly adopted policy of declaring an excluded-only local directory a successful remote deletion. A permanently blocked folder may retain originals indefinitely until its recovery dependency is resolved; the age of the originals does not release that dependency. Unrelated-operation scheduling and a user-facing recovery tool are still absent.

## Run

Use existing Python 3.13 and Node 24, with no package/database/container setup:

```sh
SYNC_PROTOTYPE_NODE=/path/to/node-24 python3 -B prototypes/sync-safety/directory-delete.py
```

The script imports the adjacent directory helper and calls the adjacent retirement module in fresh Node processes. Tests operate only on `os-sync-PROTOTYPE-tree-delete-*` temporary fixtures; recursive removal is used **only by harness cleanup**. Do not use actual Atlas or real user data. Ten injected clock units stand in for configured grace; this does not change the owner's seven-day default.

## Checks

- Eight SIGKILL boundaries: prepared tree, leaf intent, leaf displacement, leaf receipt, directory removal intent, directory removal, baseline and completion. Restart preserves frozen originals; completed replay leaves newly recreated folders/files alone.
- Late excluded/included descendants and dirty remaining leaves stop partial work without advancing the baseline or releasing originals. Existing pending work, root replacement, symlinks, missing/advanced baseline and explicit recovery pins refuse admission.
- Five capture/cleanup handoffs: snapshot-to-outbox, outbox publication, captured snapshot record, retirement intent and original unlink. Late descriptor edits keep stable candidate IDs, bytes and the old base after restart.
- Two leaves produce distinct candidate IDs; binary bytes survive. A second save leaves the first frozen candidate intact and resets only its own original's grace. Missing baseline during partial recovery does not trigger reconstruction.
- Injected capture ENOSPC and corrupt recorded snapshot bytes block reclamation while the original remains readable.

Assertions were written alongside the probe, not first observed failing before implementation. Intended Linux negative controls remove the completion fence (and incorrectly default missing completion time), rebase a late candidate to the deletion generation, and replace `rmdir` with recursive deletion. These test specific unsafe changes, not a complete mutation analysis.

## Results

[Linux output](directory-delete-linux.txt) and [macOS output](directory-delete-macos.txt) each retain the final new probe followed by the affected retirement and native-directory regressions:

| Check | Scenario groups per host | Exit |
| --- | --- | --- |
| Nonempty deletion coordinator | 32 | 0 |
| Existing retirement harness | 18 | 0 |
| Existing directory harness | 35 | 0 |

Each harness also prints a final scope marker, which is not an extra scenario. The retirement harness's three **LIMIT** demonstrations and the native directory harness's linked-worktree **COUNTEREXAMPLE** remain separate, not preservation successes. All three Linux mutants failed their intended assertion, exit **1**; the validating driver exited **0**.

The original standalone run at prototype commit `1e805d1` used Python **3.13.15** and Node **24.20.0** on both hosts; Git regression fixtures used **2.55.0**. Linux was **6.18.36**, Mac **14.7.1 / Darwin 23.6.0**. All five transferred source files matched; the changed runtime hashes were:

| Source | SHA-256 |
| --- | --- |
| `directory-delete.py` | `13b902d164e1fe3fc7255253035ae6803c9c6951b3c2a327473aa092660fec8f` |
| `directory-apply.py` | `965c668f583bde9aae71c66fe8accaf145634604816a1123eb4d6bca5547bb66` |
| `retirement.mjs` | `ea9cc6df3c7ffda66e37e09d8cd4262f4b5892510d74ea18c6a663c11ad41496` |

Python syntax compilation and `node --check retirement.mjs` passed on both hosts. Changed Markdown local-link/whitespace and Git diff checks passed. Temporary trees, mutant sources and the Mac source copy were removed; no database/container was started and no host/editor settings or packages changed. Unchanged Postgres/hub/lifecycle/editor suites, independent review and full selected-stack gates were not rerun.

## Evidence boundary

Process crashes are not power-loss or filesystem durability certification. The retained snapshot implementation still demonstrates the accepted uncaptured-write losses separately; passing preservation cases do not erase those limits. Directory scans are not an atomic snapshot. Root identity is checked on worker entry and opened ancestors are compared with the manifest; continuously moving roots/ancestors and atomic source-identity compare-and-rename remain unproven. No hostile access to private Sync state is modeled.

No general live Git relocation is attempted. No production schema/runtime/binding, concurrent-worker arbitration, arbitrary or large trees, inferred deletion, reset/resnapshot, history/candidate GC, real capacity exhaustion, permission matrix, GUI-editor/workload trial or full selected-stack integration is established. Every immutable candidate is retained in this fixture; production collection must respect unresolved work and recovery dependencies.
