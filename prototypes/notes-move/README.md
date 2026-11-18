# THROWAWAY — safe Notes move and link repair (issue #34)

**Try it (one command, Linux):**

```sh
prototypes/notes-move/try-it.sh
```

It enters the pinned Nix toolchain, starts a private PostgreSQL on a unix socket under a fresh `/tmp/os-notes-move-*` directory, seeds a small readable vault, and opens a loop: `ls`, `cat`, `links <note>`, `mv <from> <to> [--no-repair]`, `edit <note>`, `external-mv <from> <to>`, `suggestions`, `retarget [n]`, `index stop|start|status`, `quit`. It prints the same plain-language results a caller would get, and removes the database and scratch files on exit. [A logged sample session](logs/try-it-smoke.log) shows a move with repair, an external move → suggestion → retarget, and the index-stopped / `--no-repair` paths.

This settles a protocol for [Prototype: safe Notes move and link repair](https://github.com/chenxin-yan/os/issues/34). It is not production Notes, not a production Sync schema, and not a production Markdown parser.

## Question

How can Notes automatically repair internal links after an OS-managed move or rename without losing concurrent edits or presenting incomplete repair as success; and what should happen to moves made outside OS? Constraints: [ADR-0013](../../docs/adr/0013-notes-semantics.md) link profile, [ADR-0011](../../docs/adr/0011-notes-consistency.md) save/index separation, [ADR-0004](../../docs/adr/0004-sync-semantics.md) and the selected [Sync protocol](../sync-safety/decision-brief.md). Sync never parses Markdown; Notes never reads Sync's tables or tree. (The ADRs on this branch are older snapshots; the canonical ones are in the main worktree.)

## Contract as built (owner Q53–Q58)

1. **All or nothing (Q53).** Notes waits for its index to cover the Atlas head, plans at the index's position *P*, and submits **one Sync batch** under the caller's operation id: the known-identity move plus a conditional content edit for every rewritten note. Sync admits it only if the Atlas is still at *P*; otherwise it refuses with `position-changed` (no receipt, no re-evaluation). Notes replans and resubmits, at most **3 attempts**, then answers `not-moved: atlas-kept-changing` with nothing changed.
2. **Repair is a resolution diff (Q54).** For every note in the index at *P* and every link it contains (body and quoted frontmatter), resolve before the move (old paths) and after (new paths, including the note's own new folder). Rewrite only if it resolved to a file before and would resolve to a different file, to nothing, or ambiguously after. The new spelling keeps the link's style and is verified to resolve back: wikilinks use basename-if-unique else full Atlas path (extension kept only if needed); relative wikilinks stay relative; Markdown links stay file-relative (or root-absolute if authored with `/`) and percent-encoded. Only the destination substring changes; labels, fragments, titles, YAML layout, newlines and all other bytes are spliced around, never reserialized. After splicing, Notes reparses the note and checks the same links exist and each rewritten one resolves to its original target. Missing, ambiguous and invalid links are left alone.
3. **Unrepairable kinds are listed, not blocking (Q55).** Block links/embeds, metadata links in unparseable frontmatter, notes with an unresolved Sync conflict (and notes whose bytes are not valid UTF-8) are reported with a reason; the move proceeds. Outcomes are exactly: `moved` with all N repaired; `moved` with N repaired and M listed for review; `not-moved` with a reason; `unknown` after a lost response, recovered by repeating the same request with the same operation id.
4. **Index behind (Q56).** Bounded wait (default 1.5 s) for the index to cover the head, then `not-moved: index-not-ready` with index status. `--no-repair` moves anyway using Sync's accepted listing and says links were not repaired. Moving an empty folder uses Sync's listing and never waits for the index.
5. **External moves (Q57).** They reach the hub as a removal plus a creation with a new identity (Sync never claims a rename), so Notes never repairs them automatically; the links show as broken (or as silently switched, see *Findings*). Notes derives a **suggestion** only when one accepted change contains a removed file and a created file with identical bytes, the pairing is unique both ways, and something would be repaired. Confirming runs `retarget`: the same repair rule as one all-or-nothing batch (edits only). Obsidian's own rewrites arrive as ordinary edits and are never undone or repeated.
6. **Method (Q58).** Synthetic vaults only; the [recorded Obsidian snapshots](fixtures/obsidian-probe/PROVENANCE.md) are copied with provenance; no new Obsidian run; the move-related ADR-0013 fixture rows are a scenario group.

### Where "these links pointed at the removed file" lives (Q57)

Nowhere as link history. The index stores, as derived rows of the generation that applied the commit, only the pairing `(position, removed id + path, created id, digest)`, written in the same transaction as that commit. At display and at retarget time Notes recomputes the affected links from **current** link text: it resolves every link against a virtual tree with the created file put back at the removed path, and compares that with the current tree. So a suggestion means "links that would reach this file if it were still where it was". A suggestion disappears when the created file's bytes change, the old path is reoccupied, or nothing is left to repair.

**An index rebuild loses suggestions**: a replacement generation built from a later snapshot never sees the removal and the creation in one commit ([logged](logs/external-rebuild-loses-suggestion.log)). The links stay visibly broken; nothing else is lost. Rebuilding them would need replay from a cursor before the commit (Sync history still has both trees); that is not implemented and needs an owner decision. No redirect registry, note IDs, or name/content guessing were added.

## Sync interface additions (exact)

Everything else is reused unchanged: `publish_directory()` in [directory-state.sql](../sync-safety/directory-state.sql) (receipt lookup before the generation check, then one transaction for decision, revision and receipt), `decide`/`decideBatch`, `store`, `repair`, and the tree-feed snapshot/feed adapter. No SQL was changed. [sync-batch.mjs](sync-batch.mjs) is the whole Sync-side surface Notes uses:

| Capability | Input | Result |
| --- | --- | --- |
| **`submitAt(request, bodies)`** *(new)* | `{ id, atPosition, move: { entry, parent \| null, name } \| null, edits: [{ entry, expected, hash }], intent }` plus candidate bytes | `accepted {generation}` · `conflict {reason}` (receipted, e.g. `unsupported-name`) · `position-changed {position}` (not receipted). Bytes are stored and verified first. Placement preconditions are bound to the recorded tree *at `atPosition`*, so a resubmission of the same input builds an identical request. Admission is one `publish_directory(proposal, atPosition, decision)` call; the tree is then materialized before the answer. |
| **opaque `intent`** *(new)* | caller JSON stored in the receipt request | returned by `outcome(id)`; Sync never interprets it. Notes stores its input and the repair report there, so a lost response is recoverable without a second Notes log. |
| `outcome(id)` | operation id | receipt `{request, outcome}` after materializing committed state, or `null` |
| `head()`, `accepted()`, `read(path)` | — | Atlas position; accepted listing with revisions at a position; accepted bytes by digest |
| `feed(after)`, `changes(event)`, `build(generation)` | reused from tree-feed | whole-commit pages; per-commit row changes with digest-bound bytes; complete snapshot generation |
| `conflicts()` | — | entries named by unresolved replica-edit conflict receipts (the prototype has no resolution step) |
| `save(...)`, `external(...)` | — | ordinary conditional edit; **test stand-in** for another device's healthy scan arriving as one replica batch (`admit()` from scan-fallback) |

The per-note edit precondition is the existing `edit` operation's content version. A known-identity `move` keeps the entry id; folder moves carry descendants.

### Lines touched in `prototypes/sync-safety`

Only a transport parameter and one export; with `SYNC_PROTOTYPE_PGHOST` unset, the command and arguments are unchanged (`docker exec -i … psql …`, checked).

- `hub-commit.mjs` lines 15–18: `SYNC_PROTOTYPE_PGHOST` selects `psql -h <socket dir>` instead of `<containerCli> exec -i <container> psql`; new `sqlCommand`. Line 25 `sql()` and line 121 `sqlConcurrent()` spawn `sqlCommand`; line 134 exports it.
- `notes-feed.mjs` line 8 imports `sqlCommand`; line 79 `paused()` spawns it.
- `scan-fallback.mjs` line 153 also exports the existing `decideBatch`.

The sync-safety suites themselves were **not rerun**: their entry points require the labelled Docker/Podman container, which this task forbids. Their reused functions are exercised here through the new transport.

## Notes operations

| Operation | Input | Outcomes (`kind`) |
| --- | --- | --- |
| `move` | `{ op, from, to, noRepair? }` (Atlas paths) | `moved {repaired, review[], skipped, position, index}` · `not-moved {reason}` · `rejected {reason}` · *(caller-side)* `unknown` |
| `retarget` | `{ op, from: removed path, to: created file's current path }` | `retargeted {…}` · `not-retargeted {reason}` · `rejected` · `unknown` |
| `suggestions` | — | `[{ position, from, to, links }]` |
| `linksOf(note)` | note path | each link with its current resolution, from the index |

**Error vocabulary.** `not-moved` reasons: `index-not-ready` (with index state `stopped`/`failed`/`rebuilding`/`catching-up`), `atlas-kept-changing`, `source-missing`, `destination-occupied`, `destination-folder-missing`, `destination-inside-source`, `sync-<reason>` (a receipted Sync refusal, e.g. `sync-unsupported-name`). `not-retargeted`: `index-not-ready`, `no-valid-suggestion`, `atlas-kept-changing`. `rejected`: `operation-id-reused`, `invalid-input`. Review reasons: `block-reference-unsupported`, `unparseable-frontmatter`, `unresolved-sync-conflict`, `not-utf8`, `no-verified-spelling`.

**Messages** (exact strings, from `describe`): `Moved A → B. All N affected links repaired.` / `… No links needed repair.` / `… N links repaired; M need review:` followed by one line per item / `… Links were NOT repaired (--no-repair was requested).` / a suffix `(Search index: failed; the move itself is saved.)` when the commit is durable but indexing is not / `Not moved: <reason in words>. Nothing was changed.` / `Outcome unknown (the response was lost). Repeat the same command with operation id X …` / `Rejected: operation id X was already used for a different request. Nothing was changed.` "All" is never printed when M > 0.

## Recovery procedure

1. A caller that gets no response treats the outcome as **unknown** and keeps its operation id and input.
2. It repeats the **same** request with the **same** id. Notes first asks Sync for the receipt (`outcome(id)`), which materializes any committed-but-unpublished tree before answering.
3. Receipt found with the same input → return the original outcome (from the receipt and its intent); no replanning, no second commit. Receipt found with different input → `rejected: operation-id-reused`. No receipt → nothing was committed; plan and submit normally.
4. `position-changed` refusals leave no receipt, so a refused id can be retried. A Sync `conflict` at the planned position is receipted and returned again on retry.
5. Indexing runs after commit and never changes the outcome. A failed index keeps its previous coherent generation and checkpoint and resumes from it.

Each commit (move, every rewrite and any suggestion rows) is applied to the index in one transaction with its checkpoint, so a reader sees all of a move or none of it.

## Scenarios

Each group runs as `node scenarios.mjs <group>` through [check.sh](check.sh), which logs the command, its output and the command's own exit status (`pipefail`, `PIPESTATUS[0]`). Full run: `./run-all.sh` inside the pinned shell ([summary](logs/summary.txt): Node v26.13.0, PostgreSQL 18.6, Linux 6.18.36, `fsync=on`). All results below are from that run.

| Group | What it shows | Result |
| --- | --- | --- |
| [file-rename](logs/file-rename.log) | 6 links (metadata, body, fragment+label, Markdown, cross-folder) in one commit, identity kept, index coherent | pass (exit 0) |
| [file-move-across-folders](logs/file-move-across-folders.log) | relative wikilink stays relative; `[[Unique]]` that would switch gets full path; inbound links | pass; **limit** noted |
| [folder-move](logs/folder-move.log) | descendants and empty subfolder move with ids; links crossing the folder boundary in both directions rewritten, inside links untouched | pass |
| [case-and-unicode](logs/case-and-unicode.log) | case-only rename changes no bytes; NFD relative link to `Café` repaired after folder move | pass; **limit** noted |
| [asset-move](logs/asset-move.log) | image link, sized embed, plain embed | pass |
| [metadata-links](logs/metadata-links.log) | inline/block lists, both quote styles, alias, CRLF YAML, comment and unknown property byte-identical | pass |
| [fragments-and-labels](logs/fragments-and-labels.log) | chained/repeated/unresolved headings, encoded and `<…>` Markdown, titles, embeds, labels; same-note links untouched | pass |
| [bystander-switch](logs/bystander-switch.log) | source-folder capture, new ambiguity, new root exact match: each pinned to the original target | pass |
| [broken-and-ambiguous-untouched](logs/broken-and-ambiguous-untouched.log) | strict `./`, missing, literal `%20`, alias-only, dot-segment, ambiguous, prospective: bytes unchanged | pass |
| [byte-preservation](logs/byte-preservation.log) | CRLF, mixed newlines, no trailing newline, tabs, code spans, backtick/tilde fences, 3 links on one line, decoy `[[Targets]]` | pass |
| [unrepairable-listed](logs/unrepairable-listed.log) | 3 block forms, malformed-YAML metadata link, conflicted note listed; 2 repaired; message never says "All" | pass |
| [obsidian-managed-moves](logs/obsidian-managed-moves.log) | recorded Obsidian target/source/folder/asset/case-only stages vs Notes, divergences asserted | pass |
| [adr-fixture-table](logs/adr-fixture-table.log) | 9 move-related ADR-0013 fixture rows | pass |
| [race-affected-note-edited](logs/race-affected-note-edited.log) | concurrent edit kept, its new link also repaired, second attempt | pass |
| [race-new-inbound-link](logs/race-new-inbound-link.log) | note created between plan and submit is included | pass |
| [race-same-file-renamed](logs/race-same-file-renamed.log) | another rename wins; this one `not-moved: source-missing`, no receipt | pass |
| [race-destination-occupied](logs/race-destination-occupied.log) | not moved, nothing overwritten | pass |
| [race-duplicate-name](logs/race-duplicate-name.log) | a new duplicate would capture `[[Target]]`; replan pins `[[Archive/Target]]` | pass |
| [race-target-edited](logs/race-target-edited.log) | the moved note itself edited: new text kept, its relative links repaired | pass |
| [race-churn-limit](logs/race-churn-limit.log) | 3 refusals → `not-moved: atlas-kept-changing`, nothing changed | pass |
| [sync-refusal-recorded](logs/sync-refusal-recorded.log) | receipted Sync refusal is a stable not-moved; changed input rejected | pass; **limit** (ASCII names) |
| [crash-move](logs/crash-move.log) | fresh-process SIGKILL after planning, bytes staged, SQL commit (tree unpublished), tree staged, displaced, response lost: one commit, original outcome, changed input rejected, reader sees all or none | pass |
| [crash-retarget](logs/crash-retarget.log) | the same six boundaries for retarget | pass |
| [index-atomic-reader](logs/index-atomic-reader.log) | real open apply transaction: concurrent reader sees none of the move; abort leaves old; commit shows all | pass |
| [durable-move-index-failure](logs/durable-move-index-failure.log) | index failure after commit: still `moved` (also on lookup); index recovers | pass |
| [index-lagging](logs/index-lagging.log) | move waits for coverage; link added during lag is repaired | pass |
| [index-stopped](logs/index-stopped.log) / [index-failed](logs/index-failed.log) | refuses after the bounded wait (881 / 965 ms for an 800 ms bound); empty folder moves at once; `--no-repair` moves and says so | pass |
| [index-rebuilding](logs/index-rebuilding.log) | refuses while rebuilding (old generation serves coherently); succeeds after publish | pass |
| [external-plain-move](logs/external-plain-move.log) | removal + new identity; broken/switched links; one suggestion; retarget in one batch | pass |
| [external-move-plus-edit](logs/external-move-plus-edit.log) | different bytes → no suggestion | pass |
| [external-identical-files](logs/external-identical-files.log) | 2↔2 and 1↔2 identical files → no suggestion | pass |
| [external-obsidian-renamed](logs/external-obsidian-renamed.log) | recorded Obsidian rename + its rewrites → nothing to do, edits kept | pass |
| [external-retarget-race](logs/external-retarget-race.log) | retarget replans around a concurrent edit; edited created file invalidates the suggestion | pass |
| [external-rebuild-loses-suggestion](logs/external-rebuild-loses-suggestion.log) | rebuild drops the suggestion; links remain visibly broken | pass; **limit** as designed |
| [measure-inbound](logs/measure-inbound.log) | 500 links, see below | pass |
| [interface-boundary](logs/interface-boundary.log) | static check: Notes code reaches Sync only through `sync-batch.mjs`; Sync side has no Markdown parsing | pass |

**Red before green.** The [first full run](logs-first-run/summary.txt) had three red groups. All three were wrong expectations in the tests, not product failures: `race-duplicate-name` expected 2 repairs and missed the moved note's own `[[./Source]]`. The crash groups expected a changed-input reuse to be accepted after a pre-commit crash, but the same-id retry had committed by then. The negative controls then went red, some on a counter rather than on the harm. Assertions were reordered so each red shows the damage, and everything was rerun.

### Negative controls (`NOTES_MOVE_MUTANT`, read only in `sync-batch.mjs` / `notes-move.mjs`)

| Control | Scenario | Result |
| --- | --- | --- |
| drop Atlas-position condition (`no-position`: Sync re-evaluates against the current tree) | [race-duplicate-name](logs/negative-no-position-race-duplicate-name.log) | **red, exit 1**: `[[Target]]` now resolves to `Other/Target.md` |
| drop per-note revision conditions (`no-revision`) | [race-affected-note-edited](logs/negative-no-revision-race-affected-note-edited.log) | **stayed green, exit 0** — see *Findings* |
| drop both | [race-affected-note-edited](logs/negative-no-position,no-revision-race-affected-note-edited.log) | **red, exit 1**: concurrent line lost |
| move and rewrites as a sequence (`sequence`) | [crash-move](logs/negative-sequence-crash-move.log) | **red, exit 1**: after a kill at SQL commit, readers see the move with unrepaired links (half a move) |
| text search-and-replace (`text-replace`) | [byte-preservation](logs/negative-text-replace-byte-preservation.log), [bystander-switch](logs/negative-text-replace-bystander-switch.log) | **red, exit 1 / exit 1**: code spans rewritten; bystander capture missed |
| reserialize note / YAML (`reserialize`) | [byte-preservation](logs/negative-reserialize-byte-preservation.log), [metadata-links](logs/negative-reserialize-metadata-links.log) | **red, exit 1 / exit 1**: CRLF and trailing newline changed; inline YAML list rewritten |

## Measured batch behaviour

One rename of `Hub/Center.md` with 300 inbound notes plus one dense note: 302 notes, **500 links, 301 edits, 1 commit, 1 receipt**; waiting plus planning 310 ms, submit 2,635 ms, index apply 2,257 ms, receipt request 35,195 bytes ([log](logs/measure-inbound.log)). Most of the submit cost comes from the Sync prototype's per-object fsync and its **whole-tree** hub materializer (it rewrites every hub file on each commit). Index apply re-reads all bodies per commit. Planning reparses every note in the Atlas, because there is no link table. One laptop, one run: this is not a capacity estimate.

## Findings, limits and surprises

- **Owner question — per-note revision conditions are redundant under the position condition.** With one hub writer, "Atlas still at *P*" implies every planned revision is current. Dropping only the revision conditions did not turn any scenario red; dropping both did. They matter only if the position condition is later relaxed, for example to stop unrelated churn from refusing moves.
- **Owner question — liveness.** Any accepted change anywhere refuses the batch. Three refusals in a row give `atlas-kept-changing`. A replica syncing steadily can starve moves; the cost is unmeasured beyond the churn test.
- **Owner question — Markdown links without `./` are lookup shorthand under ADR-0013.** When the *source* note moves, `[s](Sibling.md)` still resolves in Notes (and Obsidian), so the rule leaves it. Ordinary Markdown tools then look for the file next to the note's new location, so these links are no longer portable. The same applies to case-only renames on case-sensitive filesystems. The accepted contract (rewrite only if the target changes) does not cover portability.
- **Surprise — external moves can silently switch links, not just break them.** After `Closed/Target.md` is moved externally, `[link](Target.md)` resolves to `Toggle/Target.md` instead of becoming missing. The suggestion and retarget handle it, but before confirmation the link points at the wrong file without warning.
- **Unresolved-conflict status is not bound to *P*.** Conflict-only receipts do not advance the Atlas position. A conflict recorded between planning and submit is not detected, and the note is rewritten; its candidate is still preserved by Sync.
- **Pre-commit crashes leave orphan bytes** in hub objects, and refused submissions do too. They are retained, not collected; the Sync prototype has no GC.
- **Shortcuts (labelled in code).** The YAML subset validator; single-line inline parsing; no indented code blocks, HTML or `%%` comments, reference-style links or nested image-in-link; the waiting caller drives the index worker; the suggestion read is a separate statement from the index snapshot (bounded by position).
- **Sync prototype limits inherited.** ASCII `[A-Za-z0-9_.-]` names for moved and created entries (Unicode and space names exist only as seeded files); whole-tree JSON; serialized harness; SIGKILL, not power loss.
- **External folder moves** pair each file separately. That path was not exercised.

No case failed the preservation contract, so nothing was escalated as a blocker. The three owner questions above are returned for decision.

## Untested

macOS and default case-insensitive APFS; a real Atlas or real notes; replica delivery of repaired notes to devices with unsynced edits (these should become ordinary Sync conflicts; not exercised); power loss and database-server crashes; a production CommonMark/YAML parser; the Unicode/case path contract beyond these fixtures; concurrent index workers; external folder moves; suggestion recovery after rebuild; performance at Atlas scale.

## Files and running

- [links.mjs](links.mjs): pure parse/resolve/generate/diff. [notes-move.mjs](notes-move.mjs): Notes runtime. [notes-move.sql](notes-move.sql): `notes` worker and suggestions tables. [sync-batch.mjs](sync-batch.mjs): Sync interface. [harness.mjs](harness.mjs): test seed and oracle (direct Sync table access, test only). [scenarios.mjs](scenarios.mjs), [run-all.sh](run-all.sh), [check.sh](check.sh), [pg.sh](pg.sh), [try-it.sh](try-it.sh) / [try-it.mjs](try-it.mjs). [fixtures/obsidian-probe](fixtures/obsidian-probe/PROVENANCE.md).
- Toolchain: `nix shell github:NixOS/nixpkgs/f9a75f41be3a74eab55d3a7679d34ad6cc0da977#{nodejs_26,postgresql_18}`. No npm packages. No containers. `pg.sh` refuses to delete anything outside `/tmp/os-notes-move-*`.
