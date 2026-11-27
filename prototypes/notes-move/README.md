# THROWAWAY — safe Notes move and link repair (issue #34)

**Try it (one command, Linux):**

```sh
prototypes/notes-move/try-it.sh
```

It enters the pinned Nix toolchain and starts a private PostgreSQL on a unix socket under a fresh `/tmp/os-notes-move-*` directory. It seeds a small readable vault and opens a loop: `ls`, `cat`, `links <note>`, `mv <from> <to> [--no-repair]`, `edit <note>`, `external-mv <from> <to>`, `suggestions`, `retarget [n]`, `index stop|start|status`, `quit`. Results are printed in the same plain language a caller would get. On exit it removes the database and scratch files. The harness and `try-it.mjs` refuse to start unless `SYNC_PROTOTYPE_PGHOST` is set, so they can never reach a container.

[A logged sample session](logs/try-it-smoke.log) shows:

- a move with repair;
- two external moves;
- `suggestions` listing every recorded link, what it resolves to now and what retarget would do;
- a retarget that rewrites one link;
- a retarget with nothing to rewrite, which lists a note edited after the move and changes nothing;
- the index-stopped, `--no-repair` and leading-`/` paths.

This settles a protocol for [Prototype: safe Notes move and link repair](https://github.com/chenxin-yan/os/issues/34). It is not production Notes, not a production Sync schema, and not a production Markdown parser.

## Question

How can Notes repair internal links automatically after an OS-managed move or rename, without losing concurrent edits and without presenting incomplete repair as success? And what should happen to moves made outside OS?

Constraints:

- [ADR-0013](../../docs/adr/0013-notes-semantics.md) link profile;
- [ADR-0011](../../docs/adr/0011-notes-consistency.md) save/index separation;
- [ADR-0004](../../docs/adr/0004-sync-semantics.md) and the selected [Sync protocol](../sync-safety/decision-brief.md);
- Sync never parses Markdown, and Notes never reads Sync's tables or tree.

The ADRs on this branch are older snapshots; the canonical ones are in the main worktree.

## Contract as built (owner Q53–Q62)

1. **All or nothing (Q53).**
   - Notes waits for its index to cover the Atlas head and plans at the index's position *P*.
   - It submits **one Sync batch** under the caller's operation id: the known-identity move plus a conditional content edit for every rewritten note.
   - Sync admits the batch only if the Atlas is still at *P*. Otherwise it refuses with `position-changed`: no receipt and no re-evaluation.
2. **Busy Atlas (Q61).** Any accepted change anywhere makes the move replan. After at most **3 attempts** the answer is `Not moved: the Atlas kept changing, try again. Nothing was changed.` There is no relevance filtering. Both conditions stay:
   - the Atlas-position condition;
   - the per-note revision condition on every edit, because Sync's contract requires a revision check on every edit. With one hub writer, the position condition already implies the revision condition, so the `no-revision` negative control stays green. That is why, not a gap.
3. **Repair is a resolution diff (Q54), plus file-relative Markdown (Q60).**
   - Every note in the index at *P* is checked, and every link this prototype's parser recognises in it (body, and quoted frontmatter values).
   - Each link is resolved before the move (old paths) and after (new paths, including the note's own new folder).
   - A link is rewritten if it resolved to a file before and, after the move, would resolve to a different file, to nothing, or ambiguously.
   - **Q60:** a Markdown link or image is also rewritten if its authored destination was a correct file-relative path before the move but would not be one afterwards. "Correct file-relative" means the destination, read strictly relative to the note's own folder as an ordinary Markdown tool reads it, names the link's target. This applies even when Notes' lookup would still find the target, for example when only the **source** note moves or a suffix lookup still matches. A leading `./` the author wrote is kept. Wikilinks are unaffected. Destinations that were never file-relative-correct (vault-lookup shorthand) keep the rule above.
   - The new spelling keeps the link's style and is verified to resolve back to the same file:
     - wikilinks use the basename if unique, else the full Atlas path (extension kept only if needed);
     - relative wikilinks stay relative;
     - Markdown links stay file-relative (or root-absolute if authored with `/`) and percent-encoded.
   - Only the destination bytes change. Labels, fragments, titles, YAML layout, newlines and all other bytes are spliced around and never reserialized.
   - After splicing, Notes reparses the note and checks that the same links exist and that each rewritten one resolves to its original target. If that check fails, the note is not rewritten and its links are listed as `no-verified-spelling`.
   - Missing, ambiguous and invalid links are left alone.
4. **Unrepairable kinds are listed, not blocking (Q55).** The move proceeds, and these are reported with a reason:
   - block links and embeds;
   - metadata links in frontmatter this prototype cannot parse;
   - notes with an unresolved Sync conflict (single-entry edits and replica batches alike);
   - notes whose bytes are not valid UTF-8;
   - rewrites that fail the self-check.
5. **Outcomes.** These are the four outcomes:
   - `moved`, with all N repaired (all links this prototype's parser recognises);
   - `moved`, with N repaired and M listed for review;
   - `not-moved` with a reason (or `rejected` for invalid input or a reused id; nothing is changed either way);
   - `unknown` after a lost response, recovered by repeating the same request with the same operation id.

   The two paths the review found throwing now return one of these (see *Recovery*). Infrastructure failures, such as an unreachable database, still raise.
6. **Index behind (Q56).**
   - Notes waits a bounded time (default 1.5 s) for the index to cover the head, then answers `not-moved: index-not-ready` with the index status.
   - `--no-repair` moves anyway using Sync's accepted listing and says links were not repaired.
   - Moving an empty folder uses Sync's listing and never waits for the index.
7. **External moves (Q57, Q59).**
   - An external move reaches the hub as a removal plus a creation with a new identity; Sync never claims a rename. Notes never repairs it automatically: links show as broken, or as silently switched to another same-named file.
   - Notes derives a **suggestion** only when all of these hold: one accepted change contains a removed file and a created file with identical bytes; the pairing is unique both ways; and something would be rewritten or listed.
   - Confirming runs `retarget` as one all-or-nothing batch of edits only, under the **Q59 rule** below.
   - Obsidian's own rewrites arrive as ordinary edits and are never undone or repeated.
8. **Parser gaps (Q62)** are labelled limits in this throwaway. They become required test cases for the production parser in [parser-acceptance.json](parser-acceptance.json); see *Parser acceptance rows*.
9. **Method (Q58).**
   - Synthetic vaults only.
   - The [recorded Obsidian snapshots](fixtures/obsidian-probe/PROVENANCE.md) are copied with provenance; there was no new Obsidian run.
   - The move-related ADR-0013 fixture rows are a scenario group.

### Retarget rule and the suggestion record (Q59)

**What is recorded.** When the index applies a commit in which a file disappears and a unique byte-identical file appears, it records which notes pointed at the removed file just before. It takes this from the before-state it already holds. Each record is:

- the note's identity;
- its content revision;
- for each link, its span start and authored spelling.

The record is stored as `notes.suggestions.links`, a derived row of the index generation that applied the commit, written in the same transaction as that commit's rows and checkpoint.

**What a confirmed retarget rewrites.** Only those recorded links, and only in notes whose content revision is still the recorded one. An unchanged note provably still holds exactly those links at those spans. A recorded link that already resolves to the created file is left alone. This repairs links the outside move **silently switched** to another same-named file: `[link](Target.md)` in `Closed/Source.md` had started resolving to `Toggle/Target.md` ([logged](logs/external-plain-move.log)).

**What is listed instead.** Every other link that the old "virtual tree" method would have touched is listed for review and never rewritten. That method puts the created file back at its old path and compares. The reasons:

- `note-changed-since-move`: the recorded note's revision changed ([logged](logs/external-retarget-note-edited.log), also between plan and submit in [external-retarget-race](logs/external-retarget-race.log)).
- `not-recorded-at-move`: the link was not among the recorded ones. Examples: a link written after the move (review case c14, [logged](logs/external-retarget-written-after-move.log)), or the moved file's own outbound links. The latter follows from the code and is not exercised by a scenario.
- The Q55 reasons above.

**What `suggestions` shows.** Each suggestion is `{ position, from, to, recorded: [{ note, link, now }], rewrite: [{ note, link }], review: [{ note, link, reason }] }`. That is every recorded link with its note, authored text and what it resolves to now (`note removed` if the note's identity is gone), then what a confirmation would rewrite and what it would list. It is not a count.

**When nothing can be rewritten.** If a retarget has nothing to rewrite, it answers `retarget… 0 links repaired; M need review` and submits **no** Sync batch: no empty commit and no receipt. The suggestion stays listed while its review items remain.

**A suggestion disappears** when any of these happens: the created file's bytes change, the old path is reoccupied, or nothing is left to rewrite or list.

**What an index rebuild loses.** A replacement generation built from a later snapshot never sees the removal and the creation in one commit. It therefore has no suggestion rows and no recorded links ([logged](logs/external-rebuild-loses-suggestion.log)). After a rebuild:

- broken links stay visibly broken;
- **links the outside move silently switched to another same-named file stay switched, with no remaining warning or suggestion.**

Rebuilding the records would need replay from a cursor before the commit; Sync history still has both trees. That is not implemented and needs an owner decision. No redirect registry, note IDs or name/content guessing were added.

## Sync interface additions (exact)

Reused unchanged:

- `publish_directory()` in [directory-state.sql](../sync-safety/directory-state.sql): receipt lookup before the generation check, then one transaction for decision, revision and receipt;
- `decide`/`decideBatch`, `store`, `repair`;
- the tree-feed snapshot/feed adapter.

No Sync SQL was changed. [sync-batch.mjs](sync-batch.mjs) is the whole Sync-side surface Notes uses. **New:**

| Capability | Input | Result |
| --- | --- | --- |
| **`submitAt(request, bodies)`** | `{ id, atPosition, move: { entry, parent \| null, name } \| null, edits: [{ entry, expected, hash }], intent }` plus candidate bytes | One of: `accepted {generation}`; `conflict {reason}` (receipted, e.g. `unsupported-name`); `position-changed {position}` (not receipted). Bytes are stored and verified first. Placement preconditions are bound to the recorded tree *at `atPosition`*, so resubmitting the same input builds an identical request. Admission is one `publish_directory(proposal, atPosition, decision)` call, and the tree is materialized before the answer. |
| **opaque `intent`** | caller JSON stored in the receipt request | Returned by `outcome(id)`; Sync never interprets it. Notes keeps its input and repair report there, so a lost response is recoverable without a second Notes log. |

**Wrappers of existing capabilities:**

| Capability | Input | Result |
| --- | --- | --- |
| `outcome(id)` | operation id | receipt `{request, outcome}` after materializing committed state, or `null` |
| `head()`, `accepted()`, `read(path)` | — | Atlas position; accepted listing with revisions at a position; accepted bytes by digest |
| `feed(after)`, `changes(event)`, `build(generation)` | — | from tree-feed: whole-commit pages; per-commit row changes with digest-bound bytes; a complete snapshot generation |
| `conflicts()` | — | Entries named by an edit in any unresolved conflict receipt: a single-entry edit or a replica batch (`operations[]`). Notes' own refused batches, which carry `atPosition`, are excluded. The prototype has no resolution step. |
| `save(...)` | — | an ordinary conditional edit |
| `external(...)` | — | **Test stand-in** for another device's healthy scan arriving as one replica batch (`admit()` from scan-fallback). An edit may carry a stale `expected` to produce a batch conflict. |

The per-note edit precondition is the existing `edit` operation's content version. A known-identity `move` keeps the entry id, and folder moves carry their descendants.

### Lines touched in `prototypes/sync-safety`

These are unchanged since `afd60e1`: a transport parameter and one export. With `SYNC_PROTOTYPE_PGHOST` unset, the command and arguments are byte-identical to before.

- `hub-commit.mjs` lines 15–18: `SYNC_PROTOTYPE_PGHOST` selects `psql -h <socket dir>` instead of `<containerCli> exec -i <container> psql`, through a new `sqlCommand`. Line 25 `sql()` and line 121 `sqlConcurrent()` spawn `sqlCommand`; line 134 exports it.
- `notes-feed.mjs` line 8 imports `sqlCommand`; line 79 `paused()` spawns it.
- `scan-fallback.mjs` line 153 also exports the existing `decideBatch`.

The sync-safety suites were **not rerun**: their entry points require the labelled Docker/Podman container, which this task forbids. Their reused functions are exercised here through the new transport. The unset-variable fallback is never reached from this directory: `harness.mjs` refuses to load without the variable ([no-socket-refused](logs/no-socket-refused.log)).

## Notes operations

| Operation | Input | Outcomes (`kind`) |
| --- | --- | --- |
| `move` | `{ op, from, to, noRepair? }` (Atlas paths) | `moved {repaired, review[], skipped, position, index}` · `not-moved {reason}` · `rejected {reason}` · *(caller-side)* `unknown` |
| `retarget` | `{ op, from: removed path, to: created file's current path }` | `retargeted {…}` · `not-retargeted {reason}` · `rejected` · `unknown` |
| `suggestions` | — | `[{ position, from, to, recorded[], rewrite[], review[] }]` (see Q59) |
| `linksOf(note)` | note path | each link with its current resolution, from the index |

**Error vocabulary:**

- `rejected`:
  - `operation-id-reused`;
  - `invalid-input`: a missing id, or a path with a leading or trailing `/`, an empty, `.` or `..` segment, or a move onto itself.
- `not-moved`:
  - `index-not-ready`, with index state `stopped`, `failed`, `rebuilding` or `catching-up`;
  - `atlas-kept-changing`;
  - `source-missing`;
  - `destination-occupied`, checked by case-insensitive, NFC-normalized comparison, so it covers every accepted spelling of the destination;
  - `destination-folder-missing`;
  - `destination-inside-source`;
  - `sync-<reason>`, a receipted Sync refusal such as `sync-unsupported-name`.
- `not-retargeted`: `index-not-ready`, `no-valid-suggestion`, `atlas-kept-changing`.
- Review reasons:
  - `block-reference-unsupported`;
  - `unparseable-frontmatter`;
  - `unresolved-sync-conflict`;
  - `not-utf8`;
  - `no-verified-spelling`;
  - `note-changed-since-move` (retarget only);
  - `not-recorded-at-move` (retarget only).

**Messages** (exact strings, from `describe`):

- `Moved A → B. All N affected links repaired (all links this prototype's parser recognises).`
- `Moved A → B. No links needed repair.`
- `Moved A → B. N links repaired; M need review:`, then one line per listed item.
- `Moved A → B. Links were NOT repaired (--no-repair was requested).`
- The suffix `(Search index: failed; the move itself is saved.)` when the commit is durable but indexing is not.
- `Not moved: <reason in words>. Nothing was changed.`, for example `Not moved: the Atlas kept changing, try again. Nothing was changed.`
- `Outcome unknown (the response was lost). Repeat the same command with operation id X …`
- `Rejected: operation id X was already used for a different request. Nothing was changed.`
- `Rejected: invalid-input.`

"All" is never printed when M > 0. The "All N" message counts only links this prototype's parser recognises; see *Limits*.

## Recovery procedure

1. A caller that gets no response treats the outcome as **unknown** and keeps its operation id and input.
2. It repeats the **same** request with the **same** id. Notes first asks Sync for the receipt (`outcome(id)`), which materializes any committed-but-unpublished tree before answering.
3. Notes answers according to what it finds:
   - Receipt found with the same input: return the original outcome, built from the receipt and its intent. There is no replanning and no second commit.
   - Receipt found with different input: `rejected: operation-id-reused`.
   - No receipt: nothing was committed, so Notes plans and submits normally.
4. **A retry that overtakes the original** (review N2, case c20):
   - The setup: an unrelated change lands while the original is in flight, so the same-id retry plans at a later position and commits first.
   - When the original then submits, Sync raises `operation identity reused`.
   - Notes catches exactly that error, rereads the receipt, and returns the committed outcome, which is the same as the retry's ([logged](logs/retry-overtakes-original.log)).
5. Refusals and conflicts at the planned position:
   - `position-changed` refusals leave no receipt, so a refused id can be retried.
   - A Sync `conflict` at the planned position is receipted and returned again on retry.
   - A retarget with nothing to rewrite submits nothing and leaves no receipt. Repeating it replans and returns the same kind of answer.
6. Indexing runs after commit and never changes the outcome. A failed index keeps its previous coherent generation and checkpoint and resumes from them.

Each commit (move, every rewrite, any suggestion rows and their recorded links) is applied to the index in one transaction with its checkpoint, so a reader sees all of a move or none of it.

## Scenarios

Each group runs as `node scenarios.mjs <group>` through [check.sh](check.sh). It logs the command, its output and the command's own exit status (`pipefail`, `PIPESTATUS[0]`).

The full run is `./run-all.sh` inside the pinned shell: 50 groups and 8 negative controls ([summary](logs/summary.txt): Node v26.13.0, PostgreSQL 18.6, Linux 6.18.36, `fsync=on`). Every result below is from that run at commit `6dcf6db`, with each log holding only that run.

**Result** means one of:

- **pass**: the group asserts the contract and exits 0;
- **limit**: the group exits 0 by asserting a known shortfall as today's behaviour;
- **fails**: a red log.

No scenario group fails. The negative controls are red on purpose.

| Group | What it shows | Result |
| --- | --- | --- |
| [file-rename](logs/file-rename.log) | 6 links (metadata, body, fragment+label, Markdown, cross-folder) in one commit; identity kept; index coherent; qualified "All 6" message | pass |
| [file-move-across-folders](logs/file-move-across-folders.log) | relative wikilink stays relative; `[[Unique]]`, which would switch, gets the full path; file-relative `[s](Sibling.md)` follows the source move (Q60) | pass |
| [md-relative-source-move](logs/md-relative-source-move.log) | Q60, source note moves: file-relative link and image rewritten to `../Moves/…`; lookup shorthand and wikilink untouched | pass |
| [md-relative-target-move](logs/md-relative-target-move.log) | Q60, target moves: `[t](Sub/T.md)` still found by suffix lookup, but rewritten so it stays a file path | pass |
| [md-relative-folder-move](logs/md-relative-folder-move.log) | Q60, folder moves: `[d](Moves/Sub/N.md)` rewritten; links inside the folder untouched | pass |
| [md-relative-dot-slash-capture](logs/md-relative-dot-slash-capture.log) | review c23: the author's `./` is kept, so a later root `Goal.md` does not capture the link | pass |
| [folder-move](logs/folder-move.log) | descendants and an empty subfolder move with their ids; links crossing the folder boundary in both directions rewritten; inside links untouched | pass |
| [case-and-unicode](logs/case-and-unicode.log) | case-only rename changes no bytes; NFD relative link to `Café` repaired after a folder move | pass; limit noted (case-only rename keeps old-case spellings) |
| [asset-move](logs/asset-move.log) | image link, sized embed, plain embed | pass; limit: **text assets only** (N4) |
| [metadata-links](logs/metadata-links.log) | inline and block lists, both quote styles, alias, CRLF YAML; comment and unknown property byte-identical | pass |
| [fragments-and-labels](logs/fragments-and-labels.log) | chained, repeated and unresolved headings; encoded and `<…>` Markdown; titles, embeds, labels; same-note links untouched | pass |
| [bystander-switch](logs/bystander-switch.log) | source-folder capture, new ambiguity, new root exact match: each pinned to the original target | pass |
| [broken-and-ambiguous-untouched](logs/broken-and-ambiguous-untouched.log) | strict `./`, missing, literal `%20`, alias-only, dot-segment, ambiguous and prospective links: bytes unchanged | pass |
| [byte-preservation](logs/byte-preservation.log) | CRLF, mixed newlines, no trailing newline, tabs, code spans, backtick and tilde fences, 3 links on one line, decoy `[[Targets]]` | pass; limit: covers code spans and fenced blocks only (indented code etc. are in `limit-parser-not-a-link`) |
| [unrepairable-listed](logs/unrepairable-listed.log) | 3 block forms, a malformed-YAML metadata link, a single-edit conflict and a **replica-batch conflict** (B2) are listed; 2 repaired; message never says "All" | pass |
| [obsidian-managed-moves](logs/obsidian-managed-moves.log) | recorded Obsidian target, source, folder, asset and case-only stages vs Notes; divergences asserted | pass |
| [adr-fixture-table](logs/adr-fixture-table.log) | 9 move-related ADR-0013 fixture rows | pass |
| [limit-parser-missed](logs/limit-parser-missed.log) | 9 [acceptance rows](parser-acceptance.json): links this parser misses, so they are left stale and not listed | **limit** |
| [limit-parser-not-a-link](logs/limit-parser-not-a-link.log) | 5 acceptance rows: text that is not a link, rewritten and counted | **limit** |
| [limit-yaml-unparseable](logs/limit-yaml-unparseable.log) | 3 acceptance rows: valid YAML reported as `unparseable-frontmatter` | **limit** |
| [race-affected-note-edited](logs/race-affected-note-edited.log) | concurrent edit kept; its new link also repaired; second attempt | pass |
| [race-new-inbound-link](logs/race-new-inbound-link.log) | a note created between plan and submit is included | pass |
| [race-same-file-renamed](logs/race-same-file-renamed.log) | another rename wins; this one is `not-moved: source-missing`, no receipt | pass |
| [race-destination-occupied](logs/race-destination-occupied.log) | not moved; nothing overwritten | pass |
| [race-duplicate-name](logs/race-duplicate-name.log) | a new duplicate would capture `[[Target]]`; the replan pins `[[Archive/Target]]` | pass |
| [race-target-edited](logs/race-target-edited.log) | the moved note itself edited: new text kept; its relative links repaired | pass |
| [race-churn-limit](logs/race-churn-limit.log) | 3 refusals → `Not moved: the Atlas kept changing, try again.`; nothing changed (Q61) | pass |
| [sync-refusal-recorded](logs/sync-refusal-recorded.log) | a receipted Sync refusal is a stable not-moved; changed input under the same id rejected | pass; limit noted (ASCII names) |
| [destination-validation](logs/destination-validation.log) | review N5, c18: leading `/`, `//`, `/./`, trailing `/` and a move onto itself → `rejected: invalid-input` with no commit; case-variant, root and NFD spellings of an occupied destination → `destination-occupied` | pass |
| [retry-overtakes-original](logs/retry-overtakes-original.log) | review N2, c20: the overtaken original returns the retry's outcome; one commit | pass |
| [repair-self-check-listed](logs/repair-self-check-listed.log) | review N2, c15: a new path whose backtick would swallow the link → listed `no-verified-spelling`; the move proceeds | pass |
| [crash-move](logs/crash-move.log) | fresh-process SIGKILL after planning, after bytes staged, after SQL commit (tree unpublished), after tree staged, after displaced, after response lost: one commit; original outcome; changed input rejected; a reader sees all or none | pass |
| [crash-retarget](logs/crash-retarget.log) | the same six boundaries for retarget | pass |
| [index-atomic-reader](logs/index-atomic-reader.log) | a real open apply transaction: a concurrent reader sees none of the move; abort leaves the old state; commit shows all | pass |
| [durable-move-index-failure](logs/durable-move-index-failure.log) | index failure after commit: still `moved` (also on lookup); the index recovers | pass |
| [index-lagging](logs/index-lagging.log) | the move waits for coverage; a link added during the lag is repaired | pass |
| [index-stopped](logs/index-stopped.log) / [index-failed](logs/index-failed.log) | refuse after the bounded wait (880 / 977 ms for an 800 ms bound); an empty folder moves at once; `--no-repair` moves and says so | pass |
| [index-rebuilding](logs/index-rebuilding.log) | refuses while rebuilding (the old generation serves coherently); succeeds after publish | pass |
| [external-plain-move](logs/external-plain-move.log) | removal plus new identity; one broken and one **silently switched** link; the suggestion lists both recorded links with their current targets; retarget rewrites both in one batch | pass |
| [external-retarget-written-after-move](logs/external-retarget-written-after-move.log) | review c14: `[[Target]]` written after the move still means `Toggle/Target.md`; listed `not-recorded-at-move`, never rewritten; the 2 recorded links rewritten | pass |
| [external-retarget-note-edited](logs/external-retarget-note-edited.log) | the recorded note was edited after the move: both links listed `note-changed-since-move`; bytes untouched; no Sync batch submitted | pass |
| [external-move-plus-edit](logs/external-move-plus-edit.log) | different bytes → no suggestion | pass |
| [external-identical-files](logs/external-identical-files.log) | 2↔2 and 1↔2 identical files → no suggestion | pass |
| [external-obsidian-renamed](logs/external-obsidian-renamed.log) | recorded Obsidian rename plus its rewrites → nothing to do; edits kept | pass |
| [external-retarget-race](logs/external-retarget-race.log) | a concurrent edit of the recorded note refuses the first submit; the replan lists its 3 links `note-changed-since-move` and keeps its bytes | pass |
| [external-rebuild-loses-suggestion](logs/external-rebuild-loses-suggestion.log) | a rebuild drops the suggestion and its recorded links; links stay as they are | **limit** (as designed) |
| [measure-inbound](logs/measure-inbound.log) | 500 links; see *Measured batch* | pass |
| [no-socket-refused](logs/no-socket-refused.log) | review N8: `scenarios.mjs` and `try-it.mjs` without `SYNC_PROTOTYPE_PGHOST` refuse before any SQL; stub `docker` and `podman` on `PATH` are never called | pass |
| [interface-boundary](logs/interface-boundary.log) | static check: Notes code reaches Sync only through `sync-batch.mjs`; the Sync side has no Markdown parsing | pass |

### Parser acceptance rows (Q62)

[parser-acceptance.json](parser-acceptance.json) is one machine-readable file the production spec can adopt directly. Each row gives:

- the seed files (including the note text) and folders;
- the move;
- `required`: the note text a production parser must produce, with the repaired count, and nothing listed for review;
- `prototype`: what this throwaway produces.

The three `limit-*` groups assert `prototype` exactly and assert that it is not `required`. If the prototype ever met a row, that group would go red.

| Row | Kind | Prototype today | Result |
| --- | --- | --- | --- |
| `table-escaped-wikilink-pipe` | missed | escaped-pipe wikilink and embed in a table cell untouched; "No links needed repair" | limit |
| `reference-link-definition` | missed | `[t]: Target.md` untouched | limit |
| `reference-image-definition` | missed | `[i]: <../Assets/image.svg>` untouched after the image moves | limit |
| `image-nested-in-link` | missed | inner `![pic](../Assets/pic.svg)` untouched after the image moves | limit |
| `wikilink-inside-markdown-label` | missed | `[see [[Target]]](Other.md)` inner link untouched | limit |
| `backslash-escaped-destination` | missed | `[t](Target\(1\).md)` untouched | limit |
| `multi-line-label` | missed | `[a label⏎across lines](Target.md)` untouched | limit |
| `wikilink-pipe-whitespace` | missed | `[[Target \| label]]`, `[[ Target]]` untouched (not observed in Obsidian) | limit |
| `yaml-escape-in-quotes` | missed | `"[[Tar\u0067et]]"` untouched | limit |
| `indented-code` | not a link | 4-space and tab-indented code rewritten; "repaired 3" for 1 real link | limit |
| `html-block-and-comment` | not a link | `<!-- -->` and `<pre>` contents rewritten; "repaired 3" | limit |
| `percent-comment` | not a link | `%% … %%` contents rewritten; "repaired 2" | limit |
| `math` | not a link | `$…$` and `$$…$$` contents rewritten; "repaired 3" | limit |
| `yaml-comment` | not a link | `# was "[[Target]]"` rewritten; "repaired 2" | limit |
| `yaml-block-scalars` | valid YAML called unparseable | `\|` and `>-` scalars → topics link listed `unparseable-frontmatter` | limit |
| `yaml-zero-indent-sequence` | valid YAML called unparseable | `- "[[Target]]"` at column 0 → listed | limit |
| `yaml-multi-line-flow-list` | valid YAML called unparseable | `[` … `]` across lines → listed | limit |

### Red before green

- **First writer** ([first run](logs-first-run/summary.txt)): three red groups, all wrong test expectations; see that run's notes in git history at `a62b4bc`.
- **This fix pass** ([red logs](logs-red/summary.txt)):
  - Every behaviour change was first added as a scenario and logged red against the `a62b4bc` implementation (commit `075957f`). Each red fails on the harm, not on a counter:

    | Item | Red group(s) | Red failure |
    | --- | --- | --- |
    | Q59 | [external-retarget-written-after-move](logs-red/external-retarget-written-after-move.log) | "a link written after the move must not be rewritten" |
    | Q59 | [external-retarget-note-edited](logs-red/external-retarget-note-edited.log) | "a note changed since the move must not be rewritten" |
    | Q59 | [external-retarget-race](logs-red/external-retarget-race.log) | the edited note rewritten |
    | Q59 | [external-plain-move](logs-red/external-plain-move.log) | the suggestion was a count |
    | Q60 | [md-relative-source-move](logs-red/md-relative-source-move.log), [md-relative-target-move](logs-red/md-relative-target-move.log), [md-relative-folder-move](logs-red/md-relative-folder-move.log), [file-move-across-folders](logs-red/file-move-across-folders.log) | file-relative path not kept |
    | Q60 | [md-relative-dot-slash-capture](logs-red/md-relative-dot-slash-capture.log) | "a later root Goal.md must not capture the repaired link" |
    | Q61 | [race-churn-limit](logs-red/race-churn-limit.log) | old message |
    | B2 | [unrepairable-listed](logs-red/unrepairable-listed.log) | "a note with a batch conflict must not be rewritten" |
    | N2 | [retry-overtakes-original](logs-red/retry-overtakes-original.log) | `ERROR: operation identity reused` |
    | N2 | [repair-self-check-listed](logs-red/repair-self-check-listed.log) | `repair changed link structure in Notes/S.md` |
    | N5 | [destination-validation](logs-red/destination-validation.log) | `/Free.md` moved |
    | N8 | [no-socket-refused](logs-red/no-socket-refused.log) | `reached a container CLI: docker exec -i os-sync-commit-prototype psql …`, recorded by the stub, not a real container |
    | qualified message | [file-rename](logs-red/file-rename.log), [durable-move-index-failure](logs-red/durable-move-index-failure.log) | old "All N" text |

  - The no-empty-commit retarget was found in the try-it session after the Q59 fix. Its red ([log](logs-red/external-retarget-note-edited-empty-commit.log): `4 !== 3`) was taken against that intermediate code, before the fix.
  - The `limit-*` groups assert today's behaviour and are not behaviour changes, so they have no red.

### Negative controls (`NOTES_MOVE_MUTANT`, read only in `sync-batch.mjs` / `notes-move.mjs`)

| Control | Scenario | Result |
| --- | --- | --- |
| drop the Atlas-position condition (`no-position`: Sync re-evaluates against the current tree) | [race-duplicate-name](logs/negative-no-position-race-duplicate-name.log) | **fails, exit 1**: `[[Target]]` now resolves to `Other/Target.md` |
| drop the per-note revision conditions (`no-revision`) | [race-affected-note-edited](logs/negative-no-revision-race-affected-note-edited.log) | **stays green, exit 0.** With one hub writer, "Atlas still at *P*" implies every planned revision is current. Both conditions are kept because Sync's contract requires a revision check on every edit (Q61). |
| drop both | [race-affected-note-edited](logs/negative-no-position,no-revision-race-affected-note-edited.log) | **fails, exit 1**: the concurrent line is lost |
| move and rewrites as a sequence (`sequence`) | [crash-move](logs/negative-sequence-crash-move.log) | **fails, exit 1**: after a kill at SQL commit, readers see the move with unrepaired links (half a move) |
| text search-and-replace (`text-replace`) | [byte-preservation](logs/negative-text-replace-byte-preservation.log), [bystander-switch](logs/negative-text-replace-bystander-switch.log) | **fails, exit 1 / exit 1**: code spans rewritten; bystander capture missed |
| reserialize the note or YAML (`reserialize`) | [byte-preservation](logs/negative-reserialize-byte-preservation.log), [metadata-links](logs/negative-reserialize-metadata-links.log) | **fails, exit 1 / exit 1**: CRLF and trailing newline changed; inline YAML list rewritten |

## Measured batch

The run renames `Hub/Center.md` with 300 inbound notes plus one dense note: 302 notes, **500 links, 301 edits, 1 commit, 1 receipt**.

| Run | Wait + planning | Submit | Index apply | Receipt request |
| --- | --- | --- | --- | --- |
| Final run ([log](logs/measure-inbound.log)) | 370 ms | 3,309 ms | 2,351 ms | 35,195 bytes |
| First writer's run, same scenario | 310 ms | 2,635 ms | 2,257 ms | — |

- Most of the submit cost comes from the Sync prototype's per-object fsync and its **whole-tree** hub materializer, which rewrites every hub file on each commit.
- Index apply re-reads all bodies per commit.
- Planning reparses every note in the Atlas, because there is no link table.
- One laptop, one run each: this is not a capacity estimate.

## Limits, findings and surprises

**"All N affected links repaired" means all links this prototype's parser recognises.** It is not a statement about the note as Obsidian or CommonMark would read it. There are two labelled counterexamples, each with logged rows:

- **Missed, left stale, not listed:**
  - wikilinks with an escaped pipe inside tables (`[[Note\|label]]`);
  - reference-style links and their definitions;
  - an image nested inside a link;
  - a wikilink inside a Markdown label;
  - backslash-escaped destinations;
  - labels that span lines;
  - whitespace around the wikilink pipe (N9; Obsidian's behaviour not observed, and ADR-0013 is silent);
  - YAML escapes inside quoted metadata links.

  If the old name is later reused, these point at a different file.
- **Rewritten although they are not links:** text inside indented code blocks, HTML blocks and comments, `%%` comments, math, and YAML comments. The byte-preservation result covers code spans and fenced blocks only.

A production parser must close both before the "all repaired" message can be trusted.

Other limits and findings:

- **Valid YAML this prototype calls unparseable (N3):** block scalars, zero-indent sequences and multi-line flow collections. Their metadata links are listed with the reason `unparseable-frontmatter`. That is safe, but the reason is wrong.
- **A link listed for review can later follow whatever file takes the old name (N7).** This is a limit of Q55 as accepted. Block links are the example. Once listed and left alone, they follow whatever file next takes the old name, without a second warning. Review case c11 (not rerun in this pass) swapped `A.md` and `B.md` in three moves; both block links ended up naming the swapped notes. Each was listed exactly once.
- **Retarget after a rebuild:** suggestions and recorded links are gone. Links the outside move silently switched stay switched, with no warning (see Q59).
- **Two external renames before confirmation lose the suggestion (N6).** The second rename removes the created file, so the first suggestion is invalid. The second commit's removed file has no links that still point at it, so there is no new suggestion. The links stay visibly broken (or silently switched). This follows from the code; the review observed the loss at `a62b4bc` (case c22), and it was not rerun here. It is consistent with Q57, but it is a gap.
- **Retarget does not rewrite the moved file's own outbound links.** They are not among the recorded links, so they are listed `not-recorded-at-move`. This follows from the code and is not exercised by a scenario.
- **A retarget with nothing to rewrite submits no Sync batch.** It answers `retargeted` with 0 repaired and lists the rest, and the suggestion stays listed while those links remain. This was chosen in this pass, so that a confirmation cannot produce an empty commit.
- **Rewrites normalise more of the destination than the moved segment (N10).** For example: `[[Target.md]]` → `[[Archive/Goal]]`, `[[A/Café]]` → `[[Café]]`, `%4D` → `M`, `<… My Note.md>` → `<… My%20Note.md>`, `[z](Target)` → `[z](Goal.md)`. All still resolve, and only destination bytes change.
- **The boundary holds by convention (N11).** `sync.feed()` events carry whole hub trees through `indexStep` as opaque values, and `interface-boundary` is a string grep.
- **Unresolved-conflict status is not bound to *P*.** Conflict receipts do not advance the Atlas position. A conflict recorded between planning and submit is not detected, and the note is rewritten; its candidate is still preserved by Sync.
- **Busy Atlas (Q61).** Any accepted change anywhere refuses the batch. A replica that syncs steadily can starve moves; the user sees "the Atlas kept changing, try again". This is unmeasured beyond the churn test.
- **Case-only renames** keep the old-case spellings. Every link still resolves under the case-insensitive profile, but plain Markdown on a case-sensitive filesystem would not follow them.
- **Pre-commit crashes and refused submissions leave orphan bytes** in hub objects. They are retained, not collected; the Sync prototype has no GC.
- **Shortcuts, labelled in code:**
  - the YAML subset validator;
  - single-line inline parsing;
  - the waiting caller drives the index worker;
  - the suggestion read is a separate statement from the index snapshot (bounded by position).
- **Sync prototype limits inherited:**
  - ASCII `[A-Za-z0-9_.-]` names for moved and created entries (Unicode, space and backtick names exist only as seeded files);
  - whole-tree JSON;
  - a serialized harness;
  - SIGKILL, not power loss.

### Corrections to the first write-up

The first report and README overclaimed in eight places:

1. "No case failed the preservation contract": wrong. Indented code, HTML and `%%` comments, math and YAML comments are rewritten. They are now logged limits.
2. "every link it contains": now "every link this prototype's parser recognises". The missed forms are logged limits.
3. "notes with an unresolved Sync conflict are reported": it covered single-entry edits only. Batch conflicts are now seen (B2).
4. "retarget: the same repair rule": it also rewrote links that never pointed at the removed file. It now follows the Q59 rule.
5. "Outcomes are exactly…": two paths threw. They now return outcomes (N2).
6. "All is never printed when M > 0": true, but "All N" was printed in the B1, B2 and B3 cases. The message is now qualified, and B1 and B2 are fixed.
7. `asset-move` "pass": it holds for text assets only (N4).
8. `byte-preservation` "pass": it holds for code spans and fenced blocks only.

## Untested

- macOS and default case-insensitive APFS;
- a real Atlas or real notes;
- replica delivery of repaired notes to devices with unsynced edits (these should become ordinary Sync conflicts; not exercised);
- power loss and database-server crashes;
- a production CommonMark/YAML parser;
- the Unicode/case path contract beyond these fixtures;
- concurrent index workers;
- **external folder moves**, which pair each file separately and were not exercised;
- chains of external renames beyond N6;
- suggestion recovery after a rebuild;
- **binary assets (N4)**: any file containing a NUL byte makes `notes.install_tree` fail with `unsupported Unicode escape sequence`, because the index stores every body as JSON text;
- the moved file's own outbound links under retarget;
- performance at Atlas scale.

## Requirements for production

1. **Two Sync capabilities.**
   - A position-conditional batch: a known-identity move plus conditional content edits, admitted only at `atPosition`, otherwise refused with `position-changed` and no receipt.
   - An opaque caller `intent` stored with the receipt and returned on lookup.

   Sync's conflict listing must name entries from batch receipts as well as single edits.
2. **The parser acceptance file.** [parser-acceptance.json](parser-acceptance.json) holds 17 rows (`required` results) that a production parser must pass, alongside ADR-0013's fixtures.
3. **The index's suggestion record.** When a commit removes a file paired with a unique identical creation, the index stores which notes pointed at it just before: note id, content revision, and each link's span and authored spelling. It is stored in the same transaction as the commit. Retarget rewrites only those links, in unchanged notes, and lists the rest with reasons. Decide whether a rebuild must replay to recover these records.
4. **The outcome vocabulary.**
   - Outcomes: `moved` / `retargeted` with all N repaired (qualified by what the parser recognises); with N repaired and M listed; `not-moved` / `not-retargeted` with a reason; `rejected`; `unknown`.
   - The not-moved, rejected and review reason lists above.
   - The recovery rule: same id and same input returns the original outcome, including when a retry overtakes the original.

## Files and running

- [links.mjs](links.mjs): pure parse, resolve, generate and diff.
- [notes-move.mjs](notes-move.mjs): the Notes runtime.
- [notes-move.sql](notes-move.sql): `notes` worker and suggestions tables, with recorded links.
- [sync-batch.mjs](sync-batch.mjs): the Sync interface.
- [harness.mjs](harness.mjs): test seed and oracle (direct Sync table access, test only). It refuses to load without `SYNC_PROTOTYPE_PGHOST`.
- [parser-acceptance.json](parser-acceptance.json).
- [scenarios.mjs](scenarios.mjs), [run-all.sh](run-all.sh), [check.sh](check.sh), [pg.sh](pg.sh), [try-it.sh](try-it.sh) / [try-it.mjs](try-it.mjs).
- [fixtures/obsidian-probe](fixtures/obsidian-probe/PROVENANCE.md).

Toolchain: `nix shell github:NixOS/nixpkgs/f9a75f41be3a74eab55d3a7679d34ad6cc0da977#{nodejs_26,postgresql_18}`. No npm packages and no containers. `pg.sh` refuses to delete anything outside `/tmp/os-notes-move-*`.
