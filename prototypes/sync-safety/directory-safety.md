# THROWAWAY — directory preconditions and excluded local contents

Question: can explicit, known entry identities support folder moves and concurrent edits without admitting stale subtree deletion, and what does that establish about preserving local `.git`? This narrows [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26); it is not a complete Sync protocol or a safe replica installer.

## Owner-accepted metadata direction

After reviewing the results, the owner accepted known-ID edits following moves, full reviewed-subtree deletion checks and structural source/destination path preconditions. Main's ADR-0004 records this partial direction. The owner did not adopt the throwaway storage schema or a native directory installer.

The [Node probe](directory-safety.mjs) and [scratch SQL](directory-state.sql) use real Postgres but deliberately store a tiny tree as JSON. This is an executable model of preconditions, not a proposed production schema.

- Entries retain their internal identities across explicit moves. A name or content digest is not an identity: two initial files deliberately have identical bytes.
- Content edits check a content version independently of placement. A known-ID edit can therefore combine with a file/folder move in either order. Moving a folder changes its placement, not every descendant's content version.
- Structural proposals bind the reviewed source/destination placement and ancestor chain. A changed ancestor or competing move requires review; moving into a descendant is invalid. Destination sibling names are unique case-insensitively **for the fixture's ASCII alphabet only**.
- Deleting a folder checks its entire reviewed subtree: membership, content versions/digests and placement. An added, edited, moved-in or moved-out descendant invalidates that proposal. A deleted subtree retains tombstone identities; late edits/creates do not recreate it, and a deleted identity cannot be reassigned to a new file.
- A full-tree generation compare-and-swap protects planning against concurrent SQL changes. On contention, re-read and re-evaluate the **original** proposal; do not replace its reviewed preconditions. An unrelated edit can pass this revalidation without becoming a false subtree conflict.
- One SQL transaction records accepted metadata and its log snapshot, or a conflict outcome, together with the operation receipt. Repeating an identity returns its old outcome; reusing it for different input fails. An injected SQL error rolls all of those writes back.

The generation gate is not a permanent global precondition imposed on callers. The fixture uses whole-tree JSON and full log snapshots because the tree has six initial entries; production needs bounded storage and subtree validation. Ten failed admission attempts stop with contention, not an endless loop or guessed success. No remote caller may supply a trusted replacement tree: the SQL helper is internal to this synthetic harness, not an API.

The later [subtree lifecycle integration](subtree-lifecycle.md) imports this admission code and orders durable candidate objects before its SQL transaction, then joins accepted receipts to replica delivery and late descendant conflicts. That integration adds separate whole-tree hub recovery; it does not make this standalone metadata harness a production publisher.

## What the filesystem checks show

These are real filesystem calls in one private temporary directory on Linux, with deterministic intervening actions, not timing-dependent stress tests or actual editor applications.

| Probe | Observation | Boundary |
| --- | --- | --- |
| Quiescent whole-folder, same-filesystem case-only rename | Document bytes, a `.git` directory and a nested `.git` file move together unchanged. | Preserves fixture bytes, not proof that a real linked worktree/submodule or an external `gitdir` relationship stays operational. No concurrent writer or crash. |
| Check destination absent, another writer creates an empty directory, then rename | Ordinary rename replaces the newly occupied directory; its inode is displaced. | A last-minute absence check is not no-clobber directory publication. The empty directory has no bytes to lose, but its occupied identity is overwritten. |
| Scan an included folder, another writer adds `.git`, then recursive remove | The excluded local Git metadata is deleted. | A clean scan does not authorize recursive removal from an independently writable replica. |
| Observe an empty directory, another writer adds `.git`, then empty-directory-only remove | `rmdir` fails with `ENOTEMPTY`; `.git` remains readable. | A useful native safe stop for this step only. It does not make preceding file removals safe or establish atomic/recoverable folder application. |

The first two counterexamples reproduce unsafe algorithms; they are **not installer implementations to adopt**. A later [native directory journal experiment](directory-apply.md) checks restricted move/empty-delete recovery on both hosts and real Git behavior; it does not extend this SQL probe into a full installer. A successful metadata transaction must not be reported as successful replica installation. Whole-folder publication/recovery, safe capture of local pending work, open descriptor lifetimes and automatic reclamation remain the unresolved native gate. No new native helper, driver, signing route or security change was attempted.

## Runnable checks

Start the isolated labelled Postgres container with [the existing scratch instructions](hub-commit.md#run), then run from the worktree root with Node 24 LTS:

```sh
node --check prototypes/sync-safety/directory-safety.mjs
node prototypes/sync-safety/directory-safety.mjs
```

The existing `hub-commit.mjs` supplies only the container/SQL/JSON/digest utilities; its one-file commit protocol is not used as a multi-file publisher. No shared helper was changed. Do not run this beside other probes using schema `probe`. The harness refuses an existing schema and an unlabelled container; its `finally` removes its own schema and `os-sync-PROTOTYPE-directory-*` tree. The SQL file is executed by the harness, including its transaction rollback check. No production Store, Atlas or host mount is used.

The checks exercise folder and file move/edit in both orders; deletion versus descendant edit/create/move-out/move-in; delete-first rejection; tombstone identity reuse; competing moves and duplicate receipts; destination occupation during admission; ASCII case-only movement and collision; cycle/name rejection; ancestor movement; unrelated-edit revalidation; SQL rollback; and the local filesystem cases above.

## Evidence limits

- **Metadata only:** the hub does not materialize a multi-file tree, publish a Notes feed or execute a crash-safe directory journal. The candidate bytes A/B/C are ordinary temporary files and remain present for the entire experiment. Their staging is not flushed/ordered into a directory durability protocol; the earlier one-file protocol cannot be assumed to extend automatically.
- **Scripted SQL interleavings:** a hook commits another request between capture and admission. This exercises the real generation gate/revalidation, not parallel process load, deadlock behavior, database-server crash or power loss. Database storage is temporary memory-backed storage.
- **Explicit identity only:** IDs come from this synthetic hub. No watcher/inode-to-entry mapper, ordinary-editor rename detection, exclusion enrollment or inferred bulk deletion is implemented. Equal bytes demonstrate ambiguity, not a resolver.
- **Narrow names/platform:** ASCII fixture components only, no production Unicode normalization/case folding, unsupported-name matrix, symlink containment, macOS case-insensitive filesystem, cross-device move, permission failure or network filesystem coverage. The original record below is Linux-only; subsequent macOS regression evidence is recorded with the subtree lifecycle integration.
- **No reclamation/reset:** tombstones, receipts, log snapshots and fixture content remain retained. No history expiry, automatic garbage collection, outbox migration, pending-conflict review UI or state-lost full-tree reset is tested here.
- **No complete protocol adoption:** full-tree JSON is throwaway. The owner accepted the metadata direction, not the entire Sync protocol; the architecture ticket remains open pending the remaining evidence.

## Recorded verification

[Captured output](directory-safety-results.txt): Node **24.20.0**, PostgreSQL **18.4**, Linux **6.18.36**. Syntax check and final normal harness exited **0**; **18 scenario groups** passed, including two filesystem counterexamples and the empty-directory safe stop. The first run failed on an ambiguous SQL parameter/column name; renaming the parameter fixed that harness error before the passing run.

Assertions were written alongside the probe, not as a prior red-green suite. Two temporary mutations then each exited **1** at the intended stale-subtree assertion: removing full-subtree validation admitted a changed subtree after retry; removing the SQL generation gate admitted a stale planned tree before revalidation. The driver confirmed both failures and exited **0**. Temporary mutation files were removed.

Markdown local links/whitespace, JavaScript syntax and Git diff checks passed. Scratch schema/files and the isolated container were removed. This standalone JS/SQL harness has no TypeScript/lint/format configuration; full-stack gates, unchanged prior probe suites, macOS/native tests and independent review were not run for this slice. No existing runtime helper or earlier SQL fixture changed.
