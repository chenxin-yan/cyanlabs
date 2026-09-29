# THROWAWAY — dependency-scoped incoming subtree journal

Question: can a replica take incoming creates, deletes and moves of files and folders from successive hub snapshots while an unrelated path is stuck in conflict? It must not overwrite local work or split a frozen outgoing batch. This follows the [repeated-scan handoff](scan-cycles.md) under [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26). **This is not a selected Sync protocol.** One tightly coupled seam is tested: a [Node/Postgres harness](incoming-journal.mjs) and a [native Python worker](incoming-journal.py).

## Candidate mechanism

- **Delivery components.** Each top-level entry of the synthetic Atlas owns its whole subtree. Its key is its ASCII-lowercased name. For every entry that differs between the local per-entry baseline and the hub snapshot, the worker connects the entry's old owner and new owner. A cross-branch move therefore joins source and destination into one component. Names that match after case folding are the same owner. A cross-branch operation cannot be declared delivered until source removal and destination publication both finish; these filesystem steps are not atomic. There is no global generation or coverage cursor, and the baseline stores no generation.
- **Stationary files take a narrower path.** A component whose changed entries are all content-only updates of existing regular files installs each file alone through a per-file journal; ancestors and siblings keep their inodes. The mechanism is documented separately in [stationary-files](stationary-files.md). The later [isolated-file creation extension](file-create.md) also permits genuinely new regular files under unchanged existing ancestry, [isolated deletion](file-delete.md) permits exact tombstones of existing regular files, and [known-ID moves](file-move.md) permit same-ID regular-file renames/reparenting whose endpoints are disjoint from other IDs. Everything below describes the whole-owner path, which components containing any other structural change still take.
- **Fences come from real footprints.** A whole-owner component is skipped (`fenced`) if it touches any of these: an owner of an unfinished journal (whole-owner or file), or an owner persisted with any record in the multi-request outbox `state/outbox/<id>.json` (formerly a single `outbox.json`; see [scan-incoming](scan-incoming.md)). That covers batches whose outcome is unknown, conflicted or not yet settled. The whole batch fences all of its owners, so its intent is never split. Other components still proceed. For stationary-file components, an edit-only record protects only the entries it touches, while structural or ambiguous records still fence their full owners.
- **Local guards before displacement.** The worker opens the root without following links and checks its identity and the configuration digest. A missing baseline stops everything. Local names in the component's owners must match the baseline exactly. A descriptor-relative inventory of those subtrees must match the baseline's paths, kinds and digests. Otherwise the component returns `pending-local`, `excluded-review` (`.git`/`.DS_Store`/`._*`) or `unsupported-kind`. Nothing else is blocked, and there is no dirty check over the whole replica. The worker validates incoming names, kinds, parents and case-fold sibling collisions (ASCII only). Every tombstone is also checked before any recovery or planning, as a historical record rather than a namespace occupant. Its name, kind and digest must be valid, and its ancestry must be existing directories, possibly deleted, up to root; see [tombstone validation](tombstone-validation.md). Hub bytes must match their digests before any journal exists.
- **Journal.** `staged` → `planned` → `held` → `published` → baseline merge → `complete`. Payloads/directories are flushed; journal records use flush + atomic replace. A crash before `planned` leaves only private staging, not an acknowledged operation.
  - **Staging and planning:** the worker stages the complete new subtrees privately and records their inode identities.
  - **Holding:** every old owner root is verified again, then native exclusive rename moves it into the operation's `held/` directory, outside Atlas. A fresh recovery process recognizes this operation's own held/staged roots by inode. If a change is found before anything is displaced, the plan becomes `cancelled`.
  - **Publishing:** before publishing, the worker checks the held trees again. Late changes or exclusions pin the operation (`changed-held-review`, `excluded-review`). Each staged root is then published with native no-replace. If an ASCII alias is visible, publication stops with `occupied`.
  - **Baseline merge:** only the operation's touched entries are merged, and only if the baseline still holds their before or after values.
- **Recovery.** A fresh process continues the same journal. It never displaces a newer occupant or reinstalls over it. A recreated source stops with `changed-tree`. If staging is missing and the destination is unrecognized, the result is `missing-staged-review`, not a guessed success. Completed journals are never replayed.
- **Held originals.** A collector compares held trees against the inventory recorded in the journal. It captures a changed held file's exact bytes and builds a stable request `op:entry:digest`. That request carries the entry's **pre-install** content version and is never rebased, so the outcome depends on the hub:
  - If the incoming operation changed that entry, the hub reports a real stale conflict.
  - If the entry was an **unchanged descendant** swept up by whole-subtree replacement, its version is still current. The hub accepts the edit, and a later pull delivers it.
  - An accepted capture is reported only after the hub tree has been repaired.
  - If an existing capture object's bytes differ, the collector stops with `capture-corrupt-review`. It records no new request and does not overwrite the object.
  - New or replaced held material is reported `held-review` and kept.
- **Journal guards on recovery.** Before any further displacement or publication, the touched baseline entries must still equal this operation's before values. Only its own merge may leave after values; baseline changes to other owners are allowed. Captured tombstone after-values are revalidated only from journal-captured before-values, `ancestors`, `history` and after-values—not ancestry supplied by the current baseline or a newer snapshot. A malformed or unprovable captured tombstone stops for review. After displacement or publication, both namespace parents are flushed again, because a crash can land inside the native rename helper.
- **Outgoing settlement.** It applies only the frozen edits to their captured baseline values using the existing metadata decision helper. It does not copy unrelated placement from the accepted hub revision: accepting an edit to a remotely moved file is not proof that the replica delivered the move. Root identity and configuration digest are checked before baseline advancement; a recovered outcome does not settle into a replaced root or changed configuration.
- **Metadata helper.** `directory-safety.mjs` `create` now accepts an explicit `kind: 'dir'` with `hash: null`. File remains the default, so earlier file-create requests are unchanged. Any other kind or hash combination returns `unsupported-kind`. The parent's red check against the unchanged helper returned `kind: 'file'` (`/tmp/os-incoming-dir-create-red.txt`, not committed). The harness includes the passing check.

## Deliberate ceilings

- **Structural fencing is conservative.** It covers whole top-level owners, not individual paths. A stuck descendant blocks its whole top-level branch, and a cross-root move joins two branches. This does not demonstrate the finest possible per-path progress.
- **Structural delivery replaces whole subtrees.** Unchanged descendants are re-copied. Between hold and publish the owner is missing from Atlas, and if the operation is pinned it stays missing. That cost and visibility gap is intentional in this small proof. Content-only components avoid it through the [stationary-file path](stationary-files.md), which has only a single-file visibility gap.
- `ponytail:` held originals, staged leftovers and completed/cancelled journals are kept **forever**. There is no tree GC and no seven-day directory retirement. The existing-file retirement policy is not applied to held trees.
- Outgoing work in this harness is frozen explicitly (edits only). It does not scan, infer local deletions or apply a bulk threshold; [scan-incoming](scan-incoming.md) adds real scans that skip journal-reserved owners. Incoming deletions are hub-admitted using the full reviewed subtree check.
- On Linux the native flag reserves only the exact final name. The case-fold check is observational, not atomic. There is no Unicode, no case-insensitive filesystem claim and no general live Git relocation: any `.git` in an affected subtree stops the component.
- One serialized worker, SIGKILL only: no power loss, parallel workers, torn journals, disk-full or permission faults. The harness supplies fresh trusted hub snapshots; out-of-order transport and a whole-replica cursor are not demonstrated. Continuously relocated roots/ancestors and general containment remain outside the inherited [native primitive's bounds](directory-apply.md).

## Run

Use the existing [scratch database setup](hub-commit.md#run) (label `os.sync-safety=throwaway`, database `sync_prototype`). Run serially with the other `probe` suites:

```sh
node --check prototypes/sync-safety/incoming-journal.mjs
python3 -B -c "import ast; ast.parse(open('prototypes/sync-safety/incoming-journal.py').read())"
node prototypes/sync-safety/incoming-journal.mjs
```

Regressions for the changed helper: `directory-safety.mjs`, `subtree-lifecycle.mjs`, `scan-fallback.mjs`, `scan-cycles.mjs`.

## Stationary-file changes to historical groups

The [stationary-file path](stationary-files.md) changes which pulls use whole-owner delivery, so these assertions changed. The group count stays **41**; the parent's Linux Postgres rerun passed, exit **0** ([evidence](stationary-files.md#verification)). Mac remains deferred.

- Result labels for content-only components are now file paths (for example `Gamma/g.md`), not owner keys. The first group also asserts that the `Alpha` and `Alpha/Sub` inodes survive the `a.md` edit.
- Groups that intentionally exercised whole-owner displacement now add an explicit structural change (an incoming create in the owner), rather than weakening assertions: dirty/new/missing descendant, `git-before-hold`/`git-in-held`, the late write to an unchanged descendant, the held original changed before publication, and the uncertain-outcome fence.
- The `symlink` guard now replaces the stationary target itself. The case with an untouched symlink sibling moved to the database-free harness.
- In the conflicted two-owner edit batch, both explicit targets (`a` after an added remote edit, `b`) stay `fenced`, while the same-owner sibling `deep` and `gamma` install. The batch, its objects and the local bytes remain unchanged.
- Late held-file captures read `held/a.md`, because the file journal retains only the original file.

## Verification

The results below were recorded for the original `2084bd1` implementation. The later multi-request outbox adaptation and its rerun status are recorded in [scan/incoming coordination](scan-incoming.md#verification); historical Mac success does not validate that adaptation.

[Linux output](incoming-journal-linux.txt) and [Mac output](incoming-journal-macos.txt) record **41 new groups on each host**, command exit **0**, plus these separately executed regressions:

| Suite | Groups per host | Result |
| --- | --- | --- |
| `directory-safety.mjs` | 18, including **two labelled unsafe counterexamples** | exit 0 |
| `subtree-lifecycle.mjs` | 29 | exit 0 |
| `scan-fallback.mjs` | 40 | exit 0 |
| `scan-cycles.mjs` | 39 | exit 0 |

The counterexamples demonstrate failure of unsafe alternatives; they are not preservation successes. Mac commands each used a fresh disposable database to avoid carrying preceding suites' delayed exec helpers into the same monitor scope ([runtime diagnosis](podman-exec.md)). No settings or retry shim changed. This is evidence across separate commands, not one successful combined Mac command. All 20 transferred source digests matched for the new suite and all 12 for each regression; they were checked again against final source.

Both hosts used Node **24.20.0**, Python **3.13.15**, PostgreSQL **18.4**, `fsync=on`, `synchronous_commit=on`. Linux kernel was **6.18.36**; Darwin was **23.6.0**, with native Mac working files and its existing Linux Podman VM only for Postgres. Changed JavaScript syntax, Python AST, Markdown local-link/whitespace and Git diff checks passed. Unrelated Notes/feed/offline/editor and selected-production-stack suites were not rerun. No elapsed seven-day workload or capacity proof is claimed.

### Review and checks that failed first

The first 33-group Linux run passed. Parent source review then found and corrected four gaps: accepted held-capture outcomes needed hub materialization; outgoing settlement needed root/configuration guards; existing capture objects needed verification; and journal recovery needed pre-mutation touched-baseline checks and parent-directory re-flush. Added groups exercised these, plus a conflicted Alpha-only batch fencing an incoming Alpha→Beta move while Gamma advances, and nonempty incoming deletion retaining descendants and rejecting a late stale edit. The resulting 40-group Linux run passed.

Independent read-only review then found that copying the entire accepted entry during outgoing settlement could falsely acknowledge an undelivered move of that **same entry**. A new real-Postgres regression failed with `beta !== alpha`. The correction applies only the frozen edits to the original baseline, preserving old placement until a subsequent physical pull. Final 41-group runs passed on both hosts; the same reviewer approved the focused correction with no further findings. Review inspected source and supplied execution evidence; it was not independent test execution.

[Negative evidence](incoming-journal-negative.txt) retains the initial directory-create red check and the settlement regression failure. Most other assertions were written alongside implementation. Two temporary Linux native-worker mutants failed intended checks: dropping dependency joining left a healthy cross-root move inconsistently delivered; disabling the native exclusive flag replaced an occupied destination. Unmodified controls passed, and the validating driver exited 0. A frozen-source variant of the missing-join mutant remained stopped by the additional baseline guard; it is **not** claimed as a mutant failure.

All test schemas, synthetic trees, copied Mac sources and owned database containers were cleaned; delayed Podman helpers may naturally outlive container removal. No real Atlas, editors, packages or host/VM configuration changed. The overall ticket remains open for owner review; this evidence does not select whole-subtree replacement, permanent retention or a complete Sync protocol.
