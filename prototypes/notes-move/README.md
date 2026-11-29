# THROWAWAY — safe Notes move and link repair (issue #34)

**Try it (one command, Linux):**

```sh
prototypes/notes-move/try-it.sh
```

It enters the pinned Nix toolchain and starts a private PostgreSQL on a unix socket under a fresh `/tmp/os-notes-move-*` directory. It seeds a small readable vault and opens a loop with these commands:

- `ls`, `cat`, `links <note>`;
- `mv <from> <to> [--no-repair]`, `edit <note>`;
- `external-mv <from> <to>`;
- `suggestions`, `retarget [n]` (one suggestion, or with no `n` every suggestion the last `suggestions` showed, in one batch), `dismiss <n>`;
- `index stop|start|status`, `index rebuild [--confirm]`;
- `quit`.

Results are printed in the same plain language a caller would get. On exit it removes the database and scratch files. Every entry point loads `sync-batch.mjs`, which refuses to start unless `SYNC_PROTOTYPE_PGHOST` is set, so nothing here can reach a container ([no-socket-refused](logs/no-socket-refused.log) checks four entry points).

[A logged sample session](logs/try-it-smoke.log) (its input: [try-it-smoke.input](logs/try-it-smoke.input)) shows:

- a move with repair;
- two moves outside OS;
- `suggestions` listing every recorded link with what it names now (including a note that followed a later outside move, and a link that is no longer there);
- `retarget` with no argument before any `suggestions`, which try-it refuses: it has no position to confirm;
- `retarget 9` with only two suggestions shown: `No such suggestion.`, and nothing is applied;
- `retarget 1`, which rewrites one link;
- `retarget` with no argument, which try-it sends with the position of its last `suggestions`; it lists a link in a note edited after the move and commits nothing; repeated, it gives the same answer;
- `dismiss 1`;
- `retarget` with no argument after a new outside move, still with the old position: nothing is applied, and the answer says 1 newer suggestion was not applied;
- `index rebuild`, which warns and names the pending suggestion, then `index rebuild --confirm`;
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

## Contract as built (owner Q53–Q66)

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
   - A link is rewritten if it named a file before and, after the move, would name a different file, nothing, or several files.
   - **Q60:** a Markdown link or image is also rewritten if its authored destination was a correct file-relative path before the move but would not be one afterwards.
     - "Correct file-relative" means the destination, read strictly relative to the note's own folder as an ordinary Markdown tool reads it, names the link's target.
     - This applies even when Notes' lookup would still find the target, for example when only the **source** note moves or a suffix lookup still matches.
     - A leading `./` the author wrote is kept. Wikilinks are unaffected.
     - Destinations that were never file-relative-correct (vault-lookup shorthand) keep the rule above.
   - **Interior dot segments (review B3).** Notes' lookup calls a destination such as `Sub/../B.md` invalid, because ADR-0013 does not treat interior dot segments as shorthand. A Markdown destination that is invalid for the lookup but names a file when read file-relative is treated as naming that file, so it gets the Q60 treatment ([md-relative-interior-dot](logs/md-relative-interior-dot.log): `[c](Sub/../B.md)` becomes `[c](Goal.md)` or `[c](../Proj/B.md)`).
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
   - rewrites that fail the self-check;
   - links recorded by a pending outside-move suggestion (Q65 rule 3, below).
5. **Outcomes.** These are the four outcomes:
   - `moved` / `retargeted`, with all N repaired (all links this prototype's parser recognises);
   - `moved` / `retargeted`, with N repaired and M listed for review;
   - `not-moved` / `not-retargeted` with a reason (or `rejected` for invalid input or a reused id; nothing is changed either way);
   - `unknown` after a lost response, recovered by repeating the same request with the same operation id.

   Infrastructure failures, such as an unreachable database, still raise.
6. **Index behind (Q56).**
   - Notes waits a bounded time (default 1.5 s) for the index to cover the head, then answers `not-moved: index-not-ready` with the index status.
   - `--no-repair` moves anyway using Sync's accepted listing and says links were not repaired.
   - Moving an empty folder uses Sync's listing and never waits for the index.
7. **Moves made outside OS (Q57, Q65, Q66).** A move outside OS reaches the hub as a removal plus a creation with a new identity; Sync never claims a rename. Notes never repairs it automatically: links show as broken, or as silently switched to another same-named file. The owner can confirm a **suggestion** (`retarget`) or reject it (`dismiss`). See *Moves made outside OS* below.
8. **Parser gaps (Q62)** are labelled limits in this throwaway. They become required test cases for the production parser in [parser-acceptance.json](parser-acceptance.json); see *Parser acceptance rows*.
9. **Method (Q58).**
   - Synthetic vaults only.
   - The [recorded Obsidian snapshots](fixtures/obsidian-probe/PROVENANCE.md) are copied with provenance; there was no new Obsidian run.
   - The move-related ADR-0013 fixture rows are a scenario group.

## Moves made outside OS (as built)

Retarget is driven by the record alone (Q65). The earlier "virtual tree" method, which put the created file back at the old path and compared, is gone from `retarget` and from `suggestions`.

### The record

The index writes the record in the same transaction that applies the commit, together with that commit's rows and checkpoint. It writes one when a single commit removes a file and creates a byte-identical file, with the pairing unique both ways (Q57). Empty files are never paired. The record is a row of `notes.suggestions` in the index generation that applied the commit ([notes-move.sql](notes-move.sql)). It holds:

- **inbound**: every link that named the removed file in the before-state, as note identity, content revision, span and authored spelling;
- **own**: every link inside the removed note, with its span, spelling and the identity of the file or asset it named in the before-state. The created file has identical bytes, so the spans apply to it while it stays at its creation revision.

Each recorded link also stores whether it was a correct file-relative path at the move (supervisor default G9), so that Q60 holds for retarget too.

A note removed in the same commit is not recorded as an inbound source. If that note was paired too, the link is recorded once, as that note's own link. Otherwise the note is gone.

### The four rules

1. **Recorded links only.**
   - Retarget rewrites a recorded link only when its note is still at the recorded content revision, and only if the link does not already name the right file. A note moved through OS but not edited still qualifies ([external-retarget-note-moved](logs/external-retarget-note-moved.log)).
   - The new spelling follows the managed-move generation rules, including Q60.
   - A recorded link whose note changed is listed `note-changed-since-move`, unless it already names the right file.
   - Nothing that is not recorded is ever rewritten. For example, a `[[Target]]` written after the move is left alone ([external-retarget-written-after-move](logs/external-retarget-written-after-move.log), review c14). A link with a recorded spelling in a changed note can be listed without being recorded; see G4 below.
   - **Invariant:** every recorded link ends rewritten, already correct, no longer there, or listed. "All N" is never printed while any recorded link is listed. Scenario groups assert it, and property P4 checks it on random sequences.
2. **The earlier suggestion owns a link (owner, Q65).** A later outside move does not record a link that an earlier, still-pending suggestion claims. That suggestion still claims the link after its note changes. "Claims" uses the definition rule 3 uses (`pins()`), plus the exact recorded span while the note is unchanged:
   - while the note is at the recorded revision, the link at the recorded span;
   - once the note has changed, every link in it with the recorded spelling that does not already name the right file (the spelling rule, G4).

   Retyping a claimed link's destination ends the claim: once the note has changed, the claim follows the recorded spelling, so a link whose spelling no longer matches is an ordinary link, and a later outside move may record it and rewrite it (fourth review N2).

   Before the fourth pass the rule was "same note, revision and span", which was only an implementation shortcut. Under it, any change to the note in between ended the claim, and a later retarget rewrote the link to the wrong file with "All 2 affected links repaired" (third review B1). The change could be the owner's edit, or a managed move's rewrite of another link in the note. Logged: [external-two-pending-same-link](logs/external-two-pending-same-link.log) (review q59k), [external-rule2-note-edited](logs/external-rule2-note-edited.log) (a3.4), [external-rule2-retarget-all](logs/external-rule2-retarget-all.log) (a3.5), [external-rule2-managed-rewrite](logs/external-rule2-managed-rewrite.log) (a3.6).
3. **Managed moves leave pending links alone.** While a suggestion is pending, a move made through OS never rewrites a link recorded in it.
   - It lists the link as `pending-outside-move` if the move would rewrite it or change what it names, and it does not then say "All".
   - This covers a managed move onto the old path, which would capture a broken recorded link without rewriting it ([external-move-onto-old-path](logs/external-move-onto-old-path.log), review N1/q59e).
4. **One batch for everything that was shown.** `retarget` with no argument takes the index position `suggestions` was read at. It applies every pending suggestion recorded at or before that position in **one** all-or-nothing Sync batch under one operation id.
   - A folder moved outside OS is repaired completely, including a note that links to two moved files and the moved notes' own relative links ([external-folder-move](logs/external-folder-move.log), review N2/N3, q59h/q59i).
   - **The position bounds the confirmation (third review L1, fourth review B1 and N3; precedent ADR-0004: an approval binds to what was reviewed).** It bounds two things:
     - **which suggestions are applied:** a suggestion recorded after the position is left pending, and the answer says how many newer suggestions were not applied;
     - **which pairings are followed:** a resolved pairing is followed only if it was recorded at or before the position. A recorded link that would follow a later pairing is listed `target-pending-outside-move` (or `note-pending-outside-move`) and nothing is committed for it.
   - The position is caller input. It is part of the request, so repeating the same operation id can never apply a suggestion the caller was not shown. A position above the index's position was never shown and is refused: `Rejected: invalid-input.` ([external-retarget-position-above-index](logs/external-retarget-position-above-index.log), positions 3 and 1,000,000,000 with the index at 2). Any position at or below the index's is accepted as given.
     - Nothing was pending when the caller looked, then an outside move arrived: the repeated request commits nothing and answers `Not retargeted: that suggestion is no longer valid. Nothing was changed. 1 newer suggestion was not applied (it was recorded after the suggestions you confirmed).` ([external-retarget-position-nothing-shown](logs/external-retarget-position-nothing-shown.log), a6.2).
     - A repeated no-op lists the same 2 links and leaves the new suggestion pending ([external-retarget-position-newer-left](logs/external-retarget-position-newer-left.log), a6.4).
     - The caller was shown `Closed/Target.md -> Closed/Renamed.md` at position 2. Then one outside change deleted `Closed/Renamed.md` and created an unrelated `Elsewhere/Unrelated.md` with the same bytes, which the index pairs at position 3 with nothing recorded. `retarget` at position 2 answers `0 links repaired; 2 need review`, both links `target-pending-outside-move`, and commits nothing. The suggestion stays; the next `suggestions` shows `Closed/Target.md -> Elsewhere/Unrelated.md`, and the owner can dismiss it ([external-retarget-position-pairing-deleted](logs/external-retarget-position-pairing-deleted.log), x4a2). Before the fix the same request answered "All 2 affected links repaired" and rewrote both links to the unrelated note.
     - The same when the shown file is renamed outside again, to `Closed/Final.md` ([external-retarget-position-pairing-renamed](logs/external-retarget-position-pairing-renamed.log), x4a). The target would be right, but it was not what was shown.
   - `retarget` of a single suggestion stays available. It names its suggestion by `from` and `to`, so it needs no position.

### Finding a recorded link now (supervisor default G4)

Rewrites only ever use exact recorded spans in notes at their recorded revision. A note that changed is handled by the spelling rule (the second reviewer's verified B1 fix):

- every current link in that note whose authored spelling equals a recorded spelling for that note is checked;
- if such a link does not name the right file, or is no longer file-relative-correct when it was at the move, it is listed `note-changed-since-move`;
- if the note has no link with a recorded spelling, its recorded links count as no longer there, so nothing is left to repair.

This also covers Obsidian's own rewrites arriving in the same change: the old spelling is gone, so nothing is listed and no suggestion stays ([external-obsidian-renamed](logs/external-obsidian-renamed.log)). It has one consequence: a link with a recorded spelling that later appears in a changed note is listed too, though never rewritten. That holds whether the link was typed or written by a later repair ([limit-spelling-rule-batch-rewrite](logs/limit-spelling-rule-batch-rewrite.log); see *Limits*). The same rule gives the "what it names now" column of `suggestions` (N10) and finds the links rules 2 and 3 protect.

### Suggestions, dismiss and when a suggestion disappears

- `suggestions` returns `{ position, pending }`. `position` is the index position it was read at; `retarget` with no argument takes it. `pending` holds each pending suggestion as `{ position, from, to, recorded: [{ note, link, now }], rewrite: [{ note, link }], review: [{ note, link, reason }] }`, where that `position` is the commit that recorded it.
  - `now` is what the link names in the note's current text, or `no longer there`, or `note removed`.
  - `rewrite` and `review` are what `retarget` of that suggestion alone would do.
- `dismiss` drops a suggestion. It changes no note and commits nothing.
- A suggestion disappears when all its recorded links are rewritten, already correct or no longer there, or when it is dismissed. Disappearance is permanent: the index marks the suggestion resolved in the transaction of the commit after which nothing is left (supervisor default G5). A suggestion with listed links stays until dismissed ([external-retarget-note-edited](logs/external-retarget-note-edited.log)).
- A retarget with nothing to rewrite commits nothing and reserves nothing; see *Recovery*, item 5.

### Supervisor defaults (not owner decisions; the owner can overrule each)

These fill gaps Q65 does not cover:

- **G1:** if the moved file (or an own link's target) is deleted later, its recorded links are listed `target-removed` ([external-removed-after-move](logs/external-removed-after-move.log)).
- **G2:** if the created file is edited after the move, inbound recorded links still retarget to it, because the pairing was proven at the commit. Its own links are then listed `note-changed-since-move` ([external-retarget-race](logs/external-retarget-race.log), part 2).
- **G3:** a recorded identity that was itself removed and paired follows its pairing to the created file. This applies when that pairing is in the same retarget batch or already resolved; a resolved pairing is followed without its own confirmation. A no-argument `retarget` follows a resolved pairing only if it was recorded at or before its position (G11).
  - If the pairing is pending but outside the batch, the link is listed `target-pending-outside-move` / `note-pending-outside-move`.
  - If it was dismissed, the link is listed `target-removed` / `note-removed`.
  - A recorded note that is otherwise gone is listed `note-removed`.
  - This is why two outside renames before confirmation now repair to the final name ([external-two-renames](logs/external-two-renames.log), review q59c), and why `to` shows where the moved file is now.
- **G4:** the spelling rule above.
- **G5:** permanent disappearance, as above. Every unique pair gets a row even with nothing recorded, so later suggestions can follow it.
- **G6:** if an outside creation reoccupies the old path, the suggestion stays. Retarget rewrites the recorded links, which now name the newcomer, to the created file. This also repairs two notes swapped outside OS in one change (review N12, q59q): at `7417899` there was no suggestion and both links stayed silently swapped ([external-swap](logs/external-swap.log)).
- **G7:** rule 3 lists a recorded link if the managed move would rewrite it, or would change what it names or its Q60 reading.
- **G8 (rejected):** there is no Notes-side operation table (ADR-0011: no second Notes mutation log). See *Recovery*, item 5.
- **G9:** the file-relative flag in the record, as above.
- **G10: rule 2 by the pin definition.** "Claims" in rule 2 is rule 3's `pins()` definition (exact span while the note is unchanged, the spelling rule once it changed), plus, while the note is unchanged, the exact recorded span even when that link already names the right file (the earlier rule). A link in a changed note that already names the right file is not claimed. This is how the supervisor reads the owner's intent in Q65 ("the earlier pending move owns the link"); the owner can overrule it.
- **G11: position-bound confirmation.** `retarget` with no argument carries the position `suggestions` returned as caller input. The position bounds both which suggestions are applied (those recorded at or before it) and which resolved pairings are followed (those recorded at or before it). A position above the index's position is refused as `invalid-input` (rule 4).

### Index rebuild (Q66)

A replacement generation built from a later snapshot never sees the removal and the creation in one commit, so a rebuild **forgets every pending suggestion and its record**. That is accepted. An explicitly requested rebuild warns first and names the pending suggestions. It proceeds only when confirmed: `rebuild(hub, name, { confirm: true })`, or `index rebuild --confirm` in try-it.

After a confirmed rebuild:

- broken links stay visibly broken;
- **a link the outside move silently switched to another same-named file stays switched, with no reminder.** The [rebuild log](logs/external-rebuild-loses-suggestion.log) asserts that `[link](Target.md)` still names `Toggle/Target.md` with no suggestion left (review N8).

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
| `external(...)` | — | **Test stand-in** for another device's healthy scan arriving as one replica batch (`admit()` from scan-fallback). An edit may carry a stale `expected` to produce a batch conflict. A folder created earlier in the batch can parent later creations, which property.mjs uses for folder moves outside OS. |

The per-note edit precondition is the existing `edit` operation's content version. A known-identity `move` keeps the entry id, and folder moves carry their descendants.

### Lines touched in `prototypes/sync-safety`

These are unchanged since `afd60e1` (`git diff 7417899 -- prototypes/sync-safety` is empty): a transport parameter and one export. With `SYNC_PROTOTYPE_PGHOST` unset, the command and arguments are byte-identical to before.

- `hub-commit.mjs` lines 15–18: `SYNC_PROTOTYPE_PGHOST` selects `psql -h <socket dir>` instead of `<containerCli> exec -i <container> psql`, through a new `sqlCommand`. Line 25 `sql()` and line 121 `sqlConcurrent()` spawn `sqlCommand`; line 134 exports it.
- `notes-feed.mjs` line 8 imports `sqlCommand`; line 79 `paused()` spawns it.
- `scan-fallback.mjs` line 153 also exports the existing `decideBatch`.

The sync-safety suites were **not rerun**: their entry points require the labelled Docker/Podman container, which this task forbids. Their reused functions are exercised here through the new transport.

The unset-variable fallback is not reached from this directory. `sync-batch.mjs` refuses to load without the variable before any SQL (review N5), and every entry point loads it. [no-socket-refused](logs/no-socket-refused.log) runs `scenarios.mjs`, `try-it.mjs`, `notes-move.mjs --worker` and `property.mjs --worker` without the variable, with stub `docker`/`podman` first on `PATH`; all refuse and no stub is called.

## Notes operations

| Operation | Input | Outcomes (`kind`) |
| --- | --- | --- |
| `move` | `{ op, from, to, noRepair? }` (Atlas paths) | `moved {repaired, review[], skipped, position, index}` · `not-moved {reason}` · `rejected {reason}` · *(caller-side)* `unknown` |
| `retarget` | `{ op, from: removed path, to: moved file's current path }` for one suggestion, or `{ op, position }` for every pending one recorded at or before `position` (from `suggestions`; at most the index's position) | `retargeted {…, newer}` · `not-retargeted {reason, newer?}` · `rejected` · `unknown`; `newer` (no argument only): pending suggestions recorded after `position`, left pending |
| `dismiss` | `{ from, to }` | `dismissed {from, to}` · `not-dismissed {reason: no-valid-suggestion}` |
| `suggestions` | — | `{ position, pending: [{ position, from, to, recorded[], rewrite[], review[] }] }` |
| `rebuild` | `(name, { confirm })` | `confirm-needed {pending[]}` (nothing done) · `rebuilt {forgotten[]}` |
| `linksOf(note)` | note path | each link with its current resolution, from the index |

**Error vocabulary:**

- `rejected`:
  - `operation-id-reused`;
  - `invalid-input`: a missing id, a `retarget` with no `from`/`to` and no non-negative integer `position` at or below the index's position, or a path with a leading or trailing `/`, an empty, `.` or `..` segment, or a move onto itself.
- `not-moved`:
  - `index-not-ready`, with index state `stopped`, `failed`, `rebuilding` or `catching-up`;
  - `atlas-kept-changing`;
  - `source-missing`;
  - `destination-occupied`, checked by case-insensitive, NFC-normalized comparison, so it covers every accepted spelling of the destination;
  - `destination-folder-missing`;
  - `destination-inside-source`;
  - `sync-<reason>`, a receipted Sync refusal such as `sync-unsupported-name`.
- `not-retargeted`: `index-not-ready`, `no-valid-suggestion` (no such pending suggestion), `atlas-kept-changing`.
- Review reasons:
  - `block-reference-unsupported`;
  - `unparseable-frontmatter`;
  - `unresolved-sync-conflict`;
  - `not-utf8`;
  - `no-verified-spelling`;
  - `pending-outside-move` (managed move, Q65 rule 3);
  - `note-changed-since-move` (retarget);
  - `note-removed`, `target-removed`, `note-pending-outside-move`, `target-pending-outside-move` (retarget, supervisor defaults G1 and G3).

**Messages** (exact strings, from `describe`):

- `Moved A → B. All N affected links repaired (all links this prototype's parser recognises).`
- `Moved A → B. No links needed repair.`
- `Moved A → B. N links repaired; M need review:`, then one line per listed item.
- `Moved A → B. Links were NOT repaired (--no-repair was requested).`
- `Retargeted links for A → B. …` (one suggestion) or `Retargeted links for every pending suggestion. …` (no argument), with the same endings.
- With no argument, when suggestions newer than the position were left: `N newer suggestion(s) was/were not applied (it was / they were recorded after the suggestions you confirmed).`, after the first sentence of a retarget answer or after `Nothing was changed.` in a refusal.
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
5. **Outcomes that commit nothing reserve nothing.**
   - This covers a retarget with nothing to rewrite, every `not-moved` / `not-retargeted` pre-check, and `position-changed` refusals. They leave no receipt, so the operation id is not bound.
   - Repeating such a request with the same input replans against the current state. With unchanged state it gives the same answer, which `external-retarget-note-edited` asserts for a no-op retarget.
   - If the caller uses the same id for a different request in between (review N6, q59j), that is caller error. The repeated original is then rejected as `operation-id-reused`.
   - **So an operation identity is bound only by a commit (third review L5).** An outcome that commits nothing is replanned when repeated, so its answer can change with the state. For example, a no-op `retarget` repeated after an outside move arrived answers again (a6.4). Since rule 4's position binding, the repeat can no longer apply the new suggestion; it says `1 newer suggestion was not applied`.
   - A Sync `conflict` at the planned position is receipted and returned again on retry.
6. Indexing runs after commit and never changes the outcome. A failed index keeps its previous coherent generation and checkpoint and resumes from them.

Each commit (a move, every rewrite, and any suggestion rows with their records and resolutions) is applied to the index in one transaction with its checkpoint, so a reader sees all of a move or none of it.

## Scenarios

Each group runs as `node scenarios.mjs <group>` through [check.sh](check.sh). It logs the command, its output and the command's own exit status (`pipefail`, `PIPESTATUS[0]`).

The full run is `./run-all.sh` inside the pinned shell ([summary](logs/summary.txt): Node v26.13.0, PostgreSQL 18.6, Linux 6.18.36, `fsync=on` for the scenario Postgres). It runs:

- 69 groups and 8 scenario negative controls;
- the property test at seed 34065 (2,000 + 2,000) and at seed 20261129 (1,000 + 1,000);
- five property replays: review a3.4, the generator's findings F1 and F2 (re-issued, see *Red before green*), the stronger-P6 case `P6-resolved`, and the fourth review's x4a2;
- three of them again under their property's mutant: a3.4 and `P6-resolved` under the P6 mutant, x4a2 under the P8 mutant;
- the two review-L8 checks: a foreign `/tmp/os-notes-move-*` directory, and `pg.sh` with a failing `initdb`;
- 8 property negative controls.

Every result below is from that one run at commit `50657e5` (exit 0, 97 logs), and each log holds only that run. The try-it smoke log is the 98th; it is not part of `run-all.sh`.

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
| [md-relative-interior-dot](logs/md-relative-interior-dot.log) | review B3, q60b: `[c](Sub/../B.md)` follows a target rename (`Goal.md`) and a source move (`../Proj/B.md`) | pass |
| [md-relative-dot-slash-capture](logs/md-relative-dot-slash-capture.log) | review c23: the author's `./` is kept, so a later root `Goal.md` does not capture the link | pass |
| [folder-move](logs/folder-move.log) | descendants and an empty subfolder move with their ids; links crossing the folder boundary in both directions rewritten; inside links untouched | pass |
| [case-and-unicode](logs/case-and-unicode.log) | case-only rename changes no bytes; NFD relative link to `Café` repaired after a folder move | pass; limit noted (case-only rename keeps old-case spellings) |
| [asset-move](logs/asset-move.log) | image link, sized embed, plain embed | pass; limit: **text assets only** (see *Limits*) |
| [metadata-links](logs/metadata-links.log) | inline and block lists, both quote styles, alias, CRLF YAML; comment and unknown property byte-identical | pass |
| [fragments-and-labels](logs/fragments-and-labels.log) | chained, repeated and unresolved headings; encoded and `<…>` Markdown; titles, embeds, labels; same-note links untouched | pass |
| [bystander-switch](logs/bystander-switch.log) | source-folder capture, new ambiguity, new root exact match: each pinned to the original target | pass |
| [broken-and-ambiguous-untouched](logs/broken-and-ambiguous-untouched.log) | strict `./`, missing, literal `%20`, alias-only, interior-dot wikilink, ambiguous and prospective links: bytes unchanged | pass |
| [byte-preservation](logs/byte-preservation.log) | CRLF, mixed newlines, no trailing newline, tabs, code spans, backtick and tilde fences, 3 links on one line, decoy `[[Targets]]` | pass; limit: covers code spans and fenced blocks only (indented code etc. are in `limit-parser-not-a-link`) |
| [unrepairable-listed](logs/unrepairable-listed.log) | 3 block forms, a malformed-YAML metadata link, a single-edit conflict and a replica-batch conflict are listed; 2 repaired; message never says "All" | pass |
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
| [destination-validation](logs/destination-validation.log) | leading `/`, `//`, `/./`, trailing `/` and a move onto itself → `rejected: invalid-input` with no commit; case-variant, root and NFD spellings of an occupied destination → `destination-occupied` | pass |
| [retry-overtakes-original](logs/retry-overtakes-original.log) | c20: the overtaken original returns the retry's outcome; one commit | pass |
| [repair-self-check-listed](logs/repair-self-check-listed.log) | c15: a new path whose backtick would swallow the link → listed `no-verified-spelling`; the move proceeds | pass |
| [crash-move](logs/crash-move.log) | fresh-process SIGKILL after planning, after bytes staged, after SQL commit (tree unpublished), after tree staged, after displaced, after response lost: one commit; original outcome; changed input rejected; a reader sees all or none | pass |
| [crash-retarget](logs/crash-retarget.log) | the same six boundaries for retarget | pass |
| [index-atomic-reader](logs/index-atomic-reader.log) | a real open apply transaction: a concurrent reader sees none of the move; abort leaves the old state; commit shows all | pass |
| [durable-move-index-failure](logs/durable-move-index-failure.log) | index failure after commit: still `moved` (also on lookup); the index recovers | pass |
| [index-lagging](logs/index-lagging.log) | the move waits for coverage; a link added during the lag is repaired | pass |
| [index-stopped](logs/index-stopped.log) / [index-failed](logs/index-failed.log) | refuse after the bounded wait (877 / 878 ms for an 800 ms bound); an empty folder moves at once; `--no-repair` moves and says so | pass |
| [index-rebuilding](logs/index-rebuilding.log) | refuses while rebuilding (the old generation serves coherently); succeeds after publish | pass |
| [external-plain-move](logs/external-plain-move.log) | removal plus new identity; one broken and one **silently switched** link; the suggestion lists both recorded links with their current targets; retarget rewrites both in one batch | pass |
| [external-retarget-written-after-move](logs/external-retarget-written-after-move.log) | c14, rule 1: `[[Target]]` written after the move is neither rewritten nor listed; "All 2" for the recorded links | pass |
| [external-retarget-note-edited](logs/external-retarget-note-edited.log) | the recorded note was edited: both links listed `note-changed-since-move`; no Sync batch; a repeated no-op retarget gives the same answer; the suggestion stays until `dismiss`, then cannot be retargeted | pass |
| [external-retarget-changed-note-switched](logs/external-retarget-changed-note-switched.log) | review B1, q59g: the edited note's `[[Target]]`, now captured by a new root `Target.md`, is listed, not dropped; no "All" | pass |
| [external-retarget-note-moved](logs/external-retarget-note-moved.log) | q59b: a recorded note moved through OS but unedited is repaired from its new folder; q59b2: moved and edited, its strict relative links are listed | pass |
| [external-two-pending-same-link](logs/external-two-pending-same-link.log) | rule 2, review B2/q59k: the switched link stays with the earlier suggestion; the later retarget leaves it; the earlier one repairs it | pass |
| [external-rule2-note-edited](logs/external-rule2-note-edited.log) | rule 2 by pin, third review B1/a3.4: the recorded note was edited between the two outside moves; the later retarget says "All 1", rewrites only `Toggle/Source.md`, and the earlier suggestion still lists both links | pass |
| [external-rule2-retarget-all](logs/external-rule2-retarget-all.log) | a3.5: the same with `retarget` and no argument: 1 repaired, both links of the edited note listed and not rewritten | pass |
| [external-rule2-managed-rewrite](logs/external-rule2-managed-rewrite.log) | a3.6: the change in between is a managed move's rewrite of `[[Other]]` in the recorded note ("All 1" for that move); the later outside move does not take `[link](Target.md)` | pass |
| [external-retarget-position-nothing-shown](logs/external-retarget-position-nothing-shown.log) | rule 4 by position, third review L1/a6.2: nothing pending when shown; the same request after an outside move commits nothing and says 1 newer suggestion was not applied; with the new position it repairs both | pass |
| [external-retarget-position-newer-left](logs/external-retarget-position-newer-left.log) | a6.4: a repeated no-op `retarget` lists the same 2 links, commits nothing, says 1 newer suggestion was not applied, and leaves it pending | pass |
| [external-retarget-position-pairing-deleted](logs/external-retarget-position-pairing-deleted.log) | rule 4, fourth review B1/x4a2: shown at position 2; the shown file is then deleted and an unrelated equal-bytes note created (pairing at 3, nothing recorded); `retarget` at 2 lists both links `target-pending-outside-move` and commits nothing; the next `suggestions` shows the new `to`, which is dismissed | pass |
| [external-retarget-position-pairing-renamed](logs/external-retarget-position-pairing-renamed.log) | x4a: the same when the shown file is renamed outside again (`Closed/Final.md`) | pass |
| [external-retarget-position-above-index](logs/external-retarget-position-above-index.log) | rule 4, fourth review N3: positions 3 and 1,000,000,000 with the index at 2 → `Rejected: invalid-input.`, no commit, no receipt; position 2 repairs both links | pass |
| [limit-spelling-rule-batch-rewrite](logs/limit-spelling-rule-batch-rewrite.log) | G4, property finding F2: a batch rewrites a link to a spelling the earlier suggestion recorded, and lists the same link for it (no "All"); afterwards that suggestion shows one spurious review item until `dismiss` | **limit** |
| [external-move-onto-old-path](logs/external-move-onto-old-path.log) | rule 3, N1/q59e: a managed move onto the old path lists both recorded links `pending-outside-move` and rewrites neither; retarget then repairs them | pass |
| [external-folder-move](logs/external-folder-move.log) | rule 4, N2/N3: two files moved outside in one change; `retarget` with no argument repairs 5 links (inbound and own) in one commit | pass |
| [external-removed-after-move](logs/external-removed-after-move.log) | G1: moved file deleted → `target-removed`; G3: recorded note deleted → `note removed`; dismissed | pass |
| [external-two-renames](logs/external-two-renames.log) | G3/G5, q59c: a second outside rename is followed; retarget repairs to the final name | pass |
| [external-swap](logs/external-swap.log) | G6, review N12/q59q: two notes swapped outside OS in one change → two suggestions; `retarget` repairs both silently swapped links | pass |
| [external-empty-files-not-paired](logs/external-empty-files-not-paired.log) | q59r: an empty note deleted and another created → no suggestion | pass |
| [external-move-plus-edit](logs/external-move-plus-edit.log) | different bytes → no suggestion | pass |
| [external-identical-files](logs/external-identical-files.log) | 2↔2 and 1↔2 identical files → no suggestion | pass |
| [external-obsidian-renamed](logs/external-obsidian-renamed.log) | recorded Obsidian rename plus its rewrites → nothing to do; edits kept | pass |
| [external-retarget-race](logs/external-retarget-race.log) | a concurrent edit of the recorded note refuses the first submit, and the replan lists its 3 links; G2: the moved file edited before submit, and the replan still repairs to it | pass |
| [external-rebuild-loses-suggestion](logs/external-rebuild-loses-suggestion.log) | Q66: the rebuild refuses without confirmation and names the suggestion; confirmed, it forgets it; the broken link stays broken and the switched link stays switched | **limit** (accepted) |
| [measure-inbound](logs/measure-inbound.log) | 500 links; see *Measured batch* | pass |
| [no-socket-refused](logs/no-socket-refused.log) | N5: `scenarios.mjs`, `try-it.mjs`, `notes-move.mjs --worker` and `property.mjs --worker` without `SYNC_PROTOTYPE_PGHOST` refuse before any SQL; stub `docker`/`podman` never called | pass |
| [interface-boundary](logs/interface-boundary.log) | static check: Notes code reaches Sync only through `sync-batch.mjs`; the Sync side has no Markdown parsing | pass |

### Parser acceptance rows (Q62)

[parser-acceptance.json](parser-acceptance.json) is one machine-readable file of required production-parser results. Each row gives:

- the seed files (including the note text) and folders;
- the move;
- `required`: the note text a production parser must produce, with the repaired count, and nothing listed for review;
- `prototype`: what this throwaway produces.

The three `limit-*` groups assert `prototype` exactly and assert that it is not `required`. If the prototype ever met a row, that group would go red.

Three rows rest on the owner's Q62 list rather than on a specification: `percent-comment`, `math` and `table-escaped-wikilink-pipe`. Each carries the note "not CommonMark and not in ADR-0013; follows owner decision Q62; not observed in Obsidian" (review N7). Read literally, CommonMark and ADR-0013 treat `%% [[Target]] %%` and `$[[Target]]$` as text containing a link. A production spec adopting these rows needs a matching line in ADR-0013. Two more rows carry their own "not observed in Obsidian" note.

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
- **Second pass** ([red logs](logs-red/summary.txt), commit `075957f`): 17 groups red against the `a62b4bc` implementation, plus one red against intermediate code; see git history at `7417899` for that table.
- **Third pass** ([red logs](logs-red-3/summary.txt)): every behaviour change was first added as a scenario and logged red against the `7417899` implementation, in commit `ec26c20` before any fix. The one exception is the swap row, as noted there. Each red fails on the harm:

  | Item | Red group | Red failure (first assertion that failed) |
  | --- | --- | --- |
  | B3 | [md-relative-interior-dot](logs-red-3/md-relative-interior-dot.log) | `Proj/A.md` = `[c](Sub/../B.md) [k](Goal.md)` ("an interior-dot file-relative destination must follow the move") |
  | Q65 rule 1 (c14) | [external-retarget-written-after-move](logs-red-3/external-retarget-written-after-move.log) | the unrecorded link was listed `not-recorded-at-move` |
  | Q65 dismiss | [external-retarget-note-edited](logs-red-3/external-retarget-note-edited.log) | `notes.dismiss is not a function` (the no-op repeat assertion before it passed) |
  | B1 (q59g) | [external-retarget-changed-note-switched](logs-red-3/external-retarget-changed-note-switched.log) | review `[]`: the captured link was dropped |
  | B1 (q59b2) | [external-retarget-note-moved](logs-red-3/external-retarget-note-moved.log) | review `[]` for the moved and edited note |
  | rule 2 (B2) | [external-two-pending-same-link](logs-red-3/external-two-pending-same-link.log) | `Closed/Source.md` became `[link](../Toggle/Moved.md)` |
  | rule 3 (N1) | [external-move-onto-old-path](logs-red-3/external-move-onto-old-path.log) | the managed move rewrote `[link](../Toggle/Target.md)` |
  | rule 4 (N2, N3) | [external-folder-move](logs-red-3/external-folder-move.log) | `Rejected: invalid-input.` for `retarget` with no argument |
  | G1, G3 | [external-removed-after-move](logs-red-3/external-removed-after-move.log) | suggestions `[]` after the moved file was deleted |
  | G3/G5 (q59c) | [external-two-renames](logs-red-3/external-two-renames.log) | suggestions `[]` after the second rename |
  | empty files (q59r) | [external-empty-files-not-paired](logs-red-3/external-empty-files-not-paired.log) | a suggestion for two unrelated empty notes |
  | G2 | [external-retarget-race](logs-red-3/external-retarget-race.log) | `Not retargeted: that suggestion is no longer valid.` |
  | Q66 | [external-rebuild-loses-suggestion](logs-red-3/external-rebuild-loses-suggestion.log) | `rebuild` returned `undefined` without warning |
  | G6 swap (N12) | [external-swap](logs-red-3/external-swap.log) | suggestions `[]` after the swap. Taken after the Q65 code was written, against the `7417899` implementation in a scratch copy (`git archive 7417899` plus the new `scenarios.mjs`): the swap result was an unplanned consequence of G6, checked once it was noticed. |
  | N5 | [no-socket-refused](logs-red-3/no-socket-refused.log) | `notes-move.mjs reached a container CLI: docker exec -i os-sync-commit-prototype psql …` (a stub on a restricted `PATH`; no real container) |

  That pass's property test found no counterexample, so it produced no further red logs.
- **Fourth pass** ([red logs](logs-red-4/summary.txt)): every behaviour change was first logged red against the `7fdf8b7` implementation, in commit `b78ede8` before any fix. The two property findings were logged red at `a128471` in commit `b349efa` before their fix. Each red fails on the harm:

  | Item | Red | Red failure (first assertion that failed) |
  | --- | --- | --- |
  | rule 2 by pin (B1, a3.4) | [external-rule2-note-edited](logs-red-4/external-rule2-note-edited.log) | `Closed/Source.md` rewritten by the later suggestion ("a later suggestion must not rewrite a link the earlier one still claims") |
  | B1, a3.5 | [external-rule2-retarget-all](logs-red-4/external-rule2-retarget-all.log) | the batch rewrote the link it listed for the earlier suggestion |
  | B1, a3.6 | [external-rule2-managed-rewrite](logs-red-4/external-rule2-managed-rewrite.log) | the link was rewritten after a managed move changed another link in the note |
  | B1 as a property (P6) | [a3.4 replay](logs-red-4/property-P6-a3.4-replay.log) ([steps](logs-red-4/property-P6-a3.4.json)), [random run](logs-red-4/property-P6-random.log) | `P6: Closed/Source.md: [link](Target.md), claimed by the still-pending suggestion for Closed/Target.md, was rewritten to [link](../Toggle/Moved.md)`; the random run fails P6 at outside sequence 0 (a directed chain) |
  | position (L1, a6.2) | [external-retarget-position-nothing-shown](logs-red-4/external-retarget-position-nothing-shown.log) | the repeated request applied a suggestion recorded after the caller's position |
  | position (L1, a6.4) | [external-retarget-position-newer-left](logs-red-4/external-retarget-position-newer-left.log) | the same operation id rewrote `Toggle/Source.md` |
  | leftover check (L8) | [property-foreign-directory](logs-red-4/property-foreign-directory.log) | a foreign `/tmp/os-notes-move-*` directory made the run exit 1 (`left: 1`) |
  | `pg.sh` (L8) | [pg-initdb-failure](logs-red-4/pg-initdb-failure.log) | `directories left by pg.sh: /tmp/os-notes-move-…` after a stub `initdb` failed |
  | F1 (generator finding) | [run](logs-red-4/property-34065-F1.log), [replay](logs-red-4/property-F1-swap-listing-replay.log) ([steps](logs-red-4/property-F1-swap-listing.json)) | `P4: B/Target.md [l](/G1/Index.md): note gone, not listed` |
  | F2 (generator finding) | [run](logs-red-4/property-20261129-F2.log), [replay](logs-red-4/property-F2-spelling-rule-replay.log) ([steps](logs-red-4/property-F2-spelling-rule.json)) | `P4: R1.md changed since the move; [[Sib]] does not name its target and is not listed` |

  P7 (rule 3) has no red against `7fdf8b7`, because rule 3 already held there; its mutant is below. F1 and F2 both reproduce on the unchanged `7fdf8b7` runtime (checked in a scratch copy); they predate that pass.
- **Fifth pass, fourth review** ([red logs](logs-red-5/summary.txt)): every behaviour change was first logged red against the `ed9b056` implementation, in commit `a2c491a` before the fix (`82b8b3c`). Each red fails on the harm:

  | Item | Red | Red failure (first assertion that failed) |
  | --- | --- | --- |
  | B1, x4a2 | [external-retarget-position-pairing-deleted](logs-red-5/external-retarget-position-pairing-deleted.log) | "a retarget at position 2 must not follow the pairing to Elsewhere/Unrelated.md recorded at position 3": `Closed/Source.md` was rewritten |
  | B1, x4a | [external-retarget-position-pairing-renamed](logs-red-5/external-retarget-position-pairing-renamed.log) | the same for `Closed/Final.md` |
  | N3 | [external-retarget-position-above-index](logs-red-5/external-retarget-position-above-index.log) | "position 3 is above the index position 2 and must apply nothing": it applied the suggestion |
  | B1 as a property (P8) | [x4a2 replay](logs-red-5/property-P8-x4a2-replay.log) ([steps](logs-red-5/property-P8-x4a2.json)); random runs at [seed 34065](logs-red-5/property-34065-outside.log) and [seed 20261129](logs-red-5/property-20261129-outside.log) (outside sequences only) | `P8: Closed/Source.md: a retarget at position 2 rewrote [[Closed/Target]] to [[Unrelated]], which names Elsewhere/Unrelated.md, a file that entered through the pairing Closed/Renamed.md -> Elsewhere/Unrelated.md recorded at position 3`; the random runs fail P8 at outside sequence 630 and 94 |
  | N1, the stronger P6 | [P6-resolved](logs-red-5/property-P6-resolved.json) under the P6 mutant: [red with the stronger P6](logs-red-5/property-P6-resolved-rule2-revision.log), [green with `ed9b056`'s P6](logs-red-5/property-P6-resolved-rule2-revision-ed9b056-P6.log); [green without the mutant](logs-red-5/property-P6-resolved-replay.log) | `P6: Closed/Source.md: [link](Target.md), claimed by the pending suggestion for Closed/Target.md (no longer pending after the retarget), was rewritten to [link](../Toggle/Moved.md)`. The wrong rewrite removed the claiming suggestion's last outstanding link, so that suggestion resolved in the same commit and the still-pending filter skipped it |
  | N5 | [try-it `retarget 9`](logs-red-5/try-it-retarget-missing.log) | not red: try-it at `ed9b056` already answered `No such suggestion.` and applied nothing (the fourth review read the code, not a run). No code change; the smoke log now includes the line |

  **Re-issued replays.** A shrunk replay keeps each retarget position of the unshrunk sequence, so the F1 and F2 files carried positions above their own index, which N3 now rejects (both replays exited 1 in the first full run, at `82b8b3c`: [logs](logs-red-5/run-all-82b8b3c/summary.txt)); they are re-issued in `logs-red-5` with each position clamped to the index position at that step, which selects the same batch under both rules, and are still red at `a128471` for the original reasons ([F1](logs-red-5/property-F1-swap-listing-clamped-a128471.log), [F2](logs-red-5/property-F2-spelling-rule-clamped-a128471.log)). The same rejection made the P4 mutant's MINIMAL line in that run an artifact (`retarget refused (invalid-input)`), so its FAIL line, not an artifact, is its evidence ([log](logs-red-5/run-all-82b8b3c/negative-property-P4-retarget-unlisted.log)); the oracle now checks the rejection as its own outcome (`above-index`).

### Negative controls (`NOTES_MOVE_MUTANT`, read only in `sync-batch.mjs` / `notes-move.mjs`)

| Control | Run | Result |
| --- | --- | --- |
| drop the Atlas-position condition (`no-position`: Sync re-evaluates against the current tree) | [race-duplicate-name](logs/negative-no-position-race-duplicate-name.log) | **fails, exit 1**: `[[Target]]` now resolves to `Other/Target.md` |
| drop the per-note revision conditions (`no-revision`) | [race-affected-note-edited](logs/negative-no-revision-race-affected-note-edited.log) | **stays green, exit 0.** With one hub writer, "Atlas still at *P*" implies every planned revision is current. Both conditions are kept because Sync's contract requires a revision check on every edit (Q61). |
| drop both | [race-affected-note-edited](logs/negative-no-position,no-revision-race-affected-note-edited.log) | **fails, exit 1**: the concurrent line is lost |
| move and rewrites as a sequence (`sequence`) | [crash-move](logs/negative-sequence-crash-move.log) | **fails, exit 1**: after a kill at SQL commit, readers see the move with unrepaired links (half a move) |
| text search-and-replace (`text-replace`) | [byte-preservation](logs/negative-text-replace-byte-preservation.log), [bystander-switch](logs/negative-text-replace-bystander-switch.log) | **fails, exit 1 / exit 1**: code spans rewritten; bystander capture missed |
| reserialize the note or YAML (`reserialize`) | [byte-preservation](logs/negative-reserialize-byte-preservation.log), [metadata-links](logs/negative-reserialize-metadata-links.log) | **fails, exit 1 / exit 1**: CRLF and trailing newline changed; inline YAML list rewritten |
| P1: drop the last planned edit of a managed move (`drop-edit`) | [property.mjs](logs/negative-property-P1-drop-edit.log) | **fails, exit 1**: managed sequence 5; shrunk: `[[B/Deep/Topic]]` names nothing after `B/Deep/Topic.md` moves to `B/F1/Topic.md` and is not listed |
| P2: reserialize the note (`reserialize`) | [property.mjs](logs/negative-property-P2-reserialize.log) | **fails, exit 1**: managed sequence 5; `B/Deep/Topic.md` changed outside link destination spans |
| P3: rewrite a recorded span although its note changed (`rewrite-changed`) | [property.mjs](logs/negative-property-P3-rewrite-changed.log) | **fails, exit 1**: outside sequence 7; `R1.md` changed outside recorded spans of a note at its recorded revision |
| P4: drop the `note-changed-since-move` listings (`retarget-unlisted`) | [property.mjs](logs/negative-property-P4-retarget-unlisted.log) | **fails, exit 1**: outside sequence 7; `[[Target]]` in the changed `R1.md` neither names its target nor is listed (with the P4 refinement below in place) |
| P5: no Q60 in the managed-move diff (`no-q60`) | [property.mjs](logs/negative-property-P5-no-q60.log) | **fails, exit 1**: managed sequence 10; shrunk: `[l](Topic.md)` in `A/Sub/Target.md` is no longer a correct file path after the note moves to `B/M2.md`, and is not listed |
| P6: rule 2 by note, revision and span only, the `7fdf8b7` definition (`rule2-revision`) | [property.mjs](logs/negative-property-P6-rule2-revision.log), [a3.4 replay](logs/negative-property-P6-rule2-revision-replay-a3.4.log), [P6-resolved replay](logs/negative-property-P6-rule2-revision-replay-P6-resolved.log) | **fails, exit 1 / exit 1 / exit 1**: outside sequence 0; `[[Index]]` in `B/Sib.md`, claimed by the pending suggestion for `B/Deep/Index.md` (still pending afterwards), rewritten to `[[S3]]` (`A/S3.md`); the a3.4 replay fails P6 on `[link](Target.md)`; the P6-resolved replay fails P6 on `[link](Target.md)` although its suggestion is no longer pending afterwards |
| P7: the managed move ignores rule 3 (`ignore-pins`) | [property.mjs](logs/negative-property-P7-ignore-pins.log) | **fails, exit 1**: managed sequence 134; the move rewrote `[[Topic]]` in `B/X0-1.md`, claimed by the pending suggestion for `B/Deep/Target.md`, to `[[B/Topic]]` |
| P8: a no-argument retarget follows resolved pairings recorded after its position, the `ed9b056` rule (`unbound-pairings`) | [property.mjs](logs/negative-property-P8-unbound-pairings.log) (0 + 2,000), [x4a2 replay](logs/negative-property-P8-unbound-pairings-replay-x4a2.log) | **fails, exit 1 / exit 1**: outside sequence 630; shrunk: a retarget at position 2 rewrote `[[A/Topic]]` in `A/Sub/R1.md` to `[[S3]]`, which names `A/S3.md`, a file that entered through the pairing `A/Topic.md -> A/S3.md` recorded at position 3; the x4a2 replay fails P8 on `[[Closed/Target]]` → `[[Unrelated]]` |

## Convergence check (property.mjs)

[property.mjs](property.mjs) generates small synthetic vaults and drives the real Notes runtime and Sync batch with random step sequences.

- **Vaults:** 4–8 notes, sometimes an SVG, in folders drawn from `A`, `B`, `A/Sub`, `C`, `B/Deep`, with the same names in different folders. A quarter of the vaults also get two notes with equal non-empty bytes.
- **Link forms:** only ones this prototype's parser recognises:
  - wikilinks with labels and headings; embeds;
  - full-path and strict relative wikilinks;
  - relative, `./`, lookup and root Markdown links, with fragments;
  - images and interior-dot Markdown links;
  - quoted metadata links;
  - missing links.
- **Steps:**
  - managed moves of files and folders;
  - outside moves: one file, two files, or a folder in one change. One in five is a move onto a path another file vacates in the same change: either a swap, or one file moving away while another takes its path;
  - edits: half delete a link or respell it as a fresh link to a random file, half add a line;
  - creations, deletions, retargets (all, or one suggestion) and dismissals.
- **Stale positions (fourth review N4):** outside sequences read `suggestions` before every step. When an earlier call exists with at least one other step in between, a no-argument retarget takes the position of a random earlier call with probability 0.2 (`STALE_SHARE`), otherwise the fresh one. The first two steps of a sequence have no such call, so the realised share is about one in seven: 223 of 1,589 no-argument retargets at seed 34065 and 105 of 819 at seed 20261129. Of those, 217 and 103 were below the index position when applied.
- **Two kinds of sequence** of 4–7 steps:
  - *managed*: mostly managed moves, with some edits, creations, deletions and outside moves;
  - *outside*: outside moves, retargets and dismissals mixed with managed moves, edits, creations and deletions. 30% of them are directed and start with the third review's B1 chain:
    1. an outside move that silently switches a link to another same-named file;
    2. a change of the recorded note: an edit, or a managed move of another file that rewrites another link in it;
    3. an outside move of the file the link switched to;
    4. a retarget, of that suggestion alone or with no argument.

    When no switching link exists, the sequence falls back to random steps.

After every step it asserts:

- **P1:** after a managed move, every link that named a file before names the same file identity afterwards, or is listed.
- **P2:** a managed move changes no byte outside link destination spans.
- **P3:** a retarget changes only recorded spans, in notes at their recorded revision.
- **P4:** after a retarget, every recorded link of the batch is rewritten, already correct, no longer there, or listed, and "All" is printed only when nothing is listed.
- **P5 (Q60):** a Markdown link that was file-relative-correct before a managed move is file-relative-correct to the same file afterwards, or is listed.
- **P6 (rule 2):** after any retarget, no link a pending suggestion claimed before it (the `pins()` definition, read from the raw records) has been rewritten to a file other than that link's recorded target, whether or not that suggestion is still pending afterwards (fourth review N1). The fourth pass's form checked only suggestions still pending afterwards, so it missed a wrong rewrite that also resolved the claiming suggestion.
- **P7 (rule 3):** a managed move never rewrites a link a pending suggestion claims.
- **P8 (G11):** a no-argument retarget at position *p* rewrites no link to a file that entered through a pairing recorded after *p*, and changes the state of no suggestion recorded after *p*.

A no-argument retarget whose position is above the index position must answer `rejected: invalid-input` and change no file and no suggestion (N3); the oracle checks this as its own outcome, `above-index`. The generator never produces such a position; a shrunk replay can.

**P4 has four outcomes, not three.** The brief's invariant names three: rewritten, already correct, listed. The fourth, "no longer there", is the spelling rule (G4). A changed note with no link of the recorded spelling has nothing a retarget could rewrite or point at. Once a note changed, its spans no longer identify the recorded link, so the spelling is the only remaining trace. The fourth outcome is where B1 hid: the earlier suggestion's link counted as "no longer there" after the later suggestion had rewritten it. P6 now covers that.

**One oracle refinement in P4 (finding F2, stated, not silent).** In P4's spelling-rule match, a span that the retarget under check itself wrote is excluded. The spelling rule is only a proxy for "the recorded link is still there", and a span the batch just wrote is provably not an older recorded link.
- What the refined P4 can no longer see: a batch rewrite whose new spelling equals an older recorded spelling. Whether that rewrite was allowed is P3's and P6's question.
- It hides nothing else: the P4 mutant is still red on P4, and the a3.4 replay is still red under the P6 mutant (*Negative controls*).
- The runtime still lists such a link afterwards, as a labelled limit (see *Limits*).

P3, P4, P6, P7 and P8 read the raw records as a test oracle and re-implement the pairing-following rule. Resolution itself uses links.mjs.

On failure it prints the seed, the sequence number and a greedily shrunk reproduction (steps dropped, then seed files dropped, while the same property still fails): `REPRO {seed, kind, sequence, vault, steps}`. `node property.mjs --replay <kind> <sequence> [seed] [file]` reruns it.

**Runs** ([seed 34065](logs/property.log), [seed 20261129](logs/property-seed-20261129.log)): seed **34065** with **2,000 managed and 2,000 outside sequences**, and seed **20261129** with **1,000 + 1,000**, 8 workers each.
- Each worker has its own private Postgres from `pg.sh start fast`, which uses `fsync=off`, and its hub scratch directory on tmpfs under `/dev/shm/os-notes-move-property-*`. The Sync prototype fsyncs every hub file it writes, and durability is not a property under test here.
- The parent removes every directory it created and logs how many of those are left (0 of 32 in each run, and 0 of 16 in each mutant run). It counts only its own directories, so another run's directory no longer fails it (review L8; [check](logs/property-foreign-directory.log)).

| Seed, kind | Sequences | Steps | Hard shapes | Checks | Wall time |
| --- | --- | --- | --- | --- | --- |
| 34065 managed | 2,000 | 11,009: 6,599 managed moves (5,034 moved), 791 outside moves, 1,705 edits, 928 creations, 777 deletions, 209 skipped | edits deleting / respelling / adding: 444 / 419 / 842; outside swaps 80, onto a vacated path 76; vaults with equal bytes 509 | P1 84,950; P2 10,252; P5 27,153; P7 3,080 (490 in changed notes); 242 links listed `pending-outside-move` | 355 s |
| 34065 outside | 2,000 | 10,961: 3,512 outside moves, 1,519 managed moves (1,239 moved), 2,126 retargets (1,137 retargeted), 279 dismissals, 1,651 edits, 654 creations, 564 deletions, 656 skipped | directed 603, of which 503 ran the whole chain (note changed by edit 303, by managed move 200); edits deleting / respelling / adding: 324 / 316 / 708; swaps 263, onto a vacated path 288; vaults with equal bytes 507; no-argument retargets 1,589, of which 223 took an earlier position (217 below the index); retargets with a pairing recorded after the position 46 | P3 2,373; P4 7,342; P6 6,558 (1,839 in changed notes; 2,066 whose suggestion was no longer pending afterwards); P7 2,949 (393); P8 2,301; 3,322 links repaired by retarget; listed by retarget: `note-changed-since-move` 972, `target-pending-outside-move` 90, `note-removed` 85, `target-removed` 71, `note-pending-outside-move` 42; P1 19,260, P2 2,449, P5 5,948; 159 `pending-outside-move` | 332 s |
| 20261129 managed | 1,000 | 5,457: 3,353 managed moves (2,511 moved), 403 outside moves, 786 edits, 444 creations, 373 deletions, 98 skipped | edits 190 / 200 / 396; swaps 43, onto a vacated path 38; equal bytes 244 | P1 42,021; P2 4,901; P5 13,190; P7 1,856 (260); 159 `pending-outside-move` | 192 s |
| 20261129 outside | 1,000 | 5,513: 1,765 outside moves, 760 managed moves (621 moved), 1,088 retargets (545 retargeted), 131 dismissals, 808 edits, 348 creations, 261 deletions, 352 skipped | directed 312, whole chain 255 (edit 149, managed move 106); edits 160 / 166 / 333; swaps 136, onto a vacated path 146; equal bytes 231; no-argument retargets 819, earlier position 105 (103 below the index); pairing after the position 18 | P3 1,209; P4 3,488; P6 3,070 (757; 1,132 no longer pending); P7 1,420 (162); P8 1,101; 1,670 repaired by retarget; listed: `note-changed-since-move` 372, `target-pending-outside-move` 33, `note-pending-outside-move` 24, `target-removed` 20, `note-removed` 18; P1 10,183, P2 1,226, P5 3,112; 84 `pending-outside-move` | 166 s |

That is about 11.5 minutes for seed 34065 and 6 minutes for seed 20261129 on this shared machine. The managed halves are unchanged from the fourth pass in every count, since the generator change touches outside sequences only.

**What it found.** In the fourth pass's first full run (at `a128471`) the extended generator found two P4 counterexamples. Both reproduce on the `7fdf8b7` runtime:

- **F1, an unlisted recorded link (fixed).** Found by the swap shape, seed 34065, outside sequence 541. A recorded link whose note is gone is listed `note-removed`, but `planRecorded` deduplicated listings by note path, offset and reason. After an outside swap, two removed notes (the Index suggestion's `B/Target.md` and the swap suggestion's `B/Target.md`) shared path and offset 107. So `[l](/G1/Index.md)` was never listed; the answer was not "All", because 4 other links were listed. Fix: no dedupe for links whose note is gone (`links.mjs`); the [replay](logs/property-replay-F1.log) is now green.
- **F2, a spurious listing (oracle refinement plus a labelled limit).** Seed 20261129, outside sequence 705. Nothing was rewritten wrongly. See the P4 refinement above, and the G4 limit under *Limits*.

The rerun at `4a4b680` found no further counterexample. In the fifth pass, P8 and the stale positions found the fourth review's B1 on the `ed9b056` runtime at both seeds (outside sequences 630 and 94; *Red before green*). The run at `50657e5` (the table above) found no counterexample.

Each property has a mutant that turns it red on its own property: P1 `drop-edit`, P2 `reserialize`, P3 `rewrite-changed`, P4 `retarget-unlisted`, P5 `no-q60`, P6 `rule2-revision`, P7 `ignore-pins`, P8 `unbound-pairings` (logs under *Negative controls*). No property was weakened to pass; P4's one refinement is stated above, with what it can no longer see.

## Measured batch

The run renames `Hub/Center.md` with 300 inbound notes plus one dense note: 302 notes, **500 links, 301 edits, 1 commit, 1 receipt**.

| Run | Wait + planning | Submit | Index apply | Receipt request |
| --- | --- | --- | --- | --- |
| This run ([log](logs/measure-inbound.log)) | 319 ms | 2,694 ms | 2,285 ms | 35,195 bytes |
| Fourth pass, same scenario | 326 ms | 4,372 ms | 2,297 ms | 35,195 bytes |

- Most of the submit cost comes from the Sync prototype's per-object fsync and its **whole-tree** hub materializer, which rewrites every hub file on each commit.
- Index apply re-reads all bodies per commit, and now also checks pending suggestions per commit.
- Planning reparses every note in the Atlas, because there is no link table.
- One machine, shared with other work, one run each: this is not a capacity estimate.

## Limits, findings and surprises

**"All N affected links repaired" means all links this prototype's parser recognises.** It is not a statement about the note as Obsidian or CommonMark would read it. There are two labelled counterexamples, each with logged rows:

- **Missed, left stale, not listed:**
  - wikilinks with an escaped pipe inside tables (`[[Note\|label]]`);
  - reference-style links and their definitions;
  - an image nested inside a link;
  - a wikilink inside a Markdown label;
  - backslash-escaped destinations;
  - labels that span lines;
  - whitespace around the wikilink pipe (Obsidian's behaviour not observed, and ADR-0013 is silent);
  - YAML escapes inside quoted metadata links.

  If the old name is later reused, these point at a different file.
- **Rewritten although they are not links:** text inside indented code blocks, HTML blocks and comments, `%%` comments, math, and YAML comments. The byte-preservation result covers code spans and fenced blocks only.

A production parser must close both before the "all repaired" message can be trusted.

Moves made outside OS:

- **A rebuild forgets pending suggestions (Q66, accepted).** After a confirmed rebuild, a link an outside move silently switched to another same-named file stays switched with no reminder ([logged](logs/external-rebuild-loses-suggestion.log)).
- **Pairing is by identical bytes alone (N12).** Two unrelated non-empty notes with the same bytes, one deleted and one created in the same change, are still paired. Only empty files are now excluded (q59r, [logged](logs/external-empty-files-not-paired.log)).
- **The spelling rule lists more than the recorded link (G4).** A link with a recorded spelling that later appears in a changed note is listed too, but never rewritten. That holds whether it was typed or written by a later repair. Property finding F2 is the repair case ([limit-spelling-rule-batch-rewrite](logs/limit-spelling-rule-batch-rewrite.log)):
  - `Sib.md` (with metadata `"[[A/Sub/Sib]]"` and body `[[Sib]]`) moves outside to `R1.md`. A first retarget rewrites its own `[[Sib]]` to `[[R1]]`; that suggestion stays pending for another, edited note.
  - `A/Sub/Sib.md` then moves outside to `C/Sib.md`. The metadata link already named the right file, so the first suggestion does not claim it (rule 2 by pin) and the second records it.
  - `retarget` with no argument answers `1 links repaired; 2 need review: R1.md: [[A/Sub/Sib]] (note-changed-since-move), B/Ref.md: …`, so no "All". The batch rewrote the link to `[[Sib]]`, which names `C/Sib.md`, the file it was written for, and in the same answer listed its old text for the first suggestion.
  - The first suggestion afterwards lists `R1.md: [[Sib]] (note-changed-since-move)`, because it has the spelling of its own recorded `[[Sib]]`. That is one spurious review item until `dismiss`, which clears it and changes no note.
- **A resolved pairing is followed without its own confirmation (G3).** Two outside renames now repair to the final name, which is what the reviewer expected. But the second pairing's identical-bytes evidence is trusted when the first suggestion is confirmed. `to` in `suggestions` shows the final path before confirmation, and a no-argument `retarget` follows only pairings recorded at or before the position it was shown (G11), so a pairing recorded later is listed, not followed.
- **Dismissal is a flag on the index's own derived row.** It is lost with the generation on a rebuild, as Q66 accepts for the suggestions themselves.
- **A dismissed suggestion's links become ordinary links that name whatever they name now (third review L3).** The result depends on the order of dismissal and later outside moves.
  - Dismiss the first suggestion, then a second outside move happens: the second suggestion records the switched `[link](Target.md)` and rewrites it to `../Toggle/Moved.md` with "All 2 affected links repaired" (a3.1).
  - Both moves happen, then the first is dismissed: the link is in nobody's record and stays `[link](Target.md)`, naming nothing, after "All 1 affected links repaired" (a3.2).
  - A pairing with nothing recorded is resolved at once, so it is never shown and cannot be rejected (`dismiss` answers `not-dismissed`). Yet G3 follows it: in a2.4, `[t](T.md)` became `../Y/U.md` through two such pairings.
- **A note moved and edited outside OS in one change has no pairing (third review L4).** Its bytes differ, so its own links are not recorded or repaired, and "All N" does not cover them. In a5.5, `P/A.md` moved and `P/B.md` moved and was edited in the same change; `retarget` printed "All 1 affected links repaired" while the new `Y/B.md` still has `[[P/A]]`, which names nothing.
- **A rewrite of another link in a note strands that note's recorded links (third review L2).** A managed move, or a retarget of a single suggestion, that rewrites any other link in a note with recorded links changes its revision. Those recorded links then become permanent `note-changed-since-move` review items.
  - In a4.1 a managed folder move while a suggestion was pending printed `Moved Closed → Archive/Closed. All 3 affected links repaired`. That "All 3" is about that move's own links only. The move had rewritten other links in both notes that carry recorded links, and `retarget` then printed `0 links repaired; 3 need review`, all `note-changed-since-move`, including the silently switched `[link](Target.md)`.
  - In a5.2, retarget of one suggestion changed `X/A.md`. The two links listed for the other suggestion could then never be rewritten.
  - Running `retarget` with no argument first avoids it, because all pending suggestions are planned at once.
  - Rules 1 and 3 hold to the letter. A production index could carry a record across Notes' own rewrites, since Notes knows the spans it replaced (see *Requirements for production*).
- **An operation identity is bound only by a commit (third review L5).** Outcomes that commit nothing, such as a no-op retarget or any refusal, are replanned when repeated, so the answer can change with the state (*Recovery*, item 5). Since the fourth pass, the position in a no-argument `retarget` means such a repeat can no longer apply a suggestion the caller was not shown.

Q60 and repair:

- **When the two readings already disagree, the lookup wins (review N9, q60e/q60d).** Take `Notes/A.md` = `[x](Target.md)` with both `Notes/Target.md` and a root `Target.md`. Notes names the root file (ADR-0013 root precedence; the recorded Obsidian snapshot agrees), while a plain Markdown tool reads the neighbour. Moving the root file rewrites the link to `../Archive/Target.md`, which for a plain tool is a different target than before. The same holds for `![i](pic.svg)`.
- **A bare file-relative link is rewritten bare (N9, c23 rerun).** For example, `[b](Goal.md)`; a later root `Goal.md` then captures it. Only an authored `./` is protected ([md-relative-dot-slash-capture](logs/md-relative-dot-slash-capture.log)).
- **A link listed for review can later follow whatever file takes the old name.** This is a limit of Q55 as accepted. Block links are the example: once listed and left alone, they follow whatever file next takes the old name, without a second warning. First-review case c11 swapped `A.md` and `B.md` in three moves, and both block links ended up naming the swapped notes. Each was listed exactly once. Neither later pass reran c11.
- **Rewrites normalise more of the destination than the moved segment.** For example: `[[Target.md]]` → `[[Archive/Goal]]`, `[[A/Café]]` → `[[Café]]`, `%4D` → `M`, `<… My Note.md>` → `<… My%20Note.md>`, `[z](Target)` → `[z](Goal.md)`. All still resolve, and only destination bytes change.
- **Case-only renames** keep the old-case spellings. Every link still resolves under the case-insensitive profile, but plain Markdown on a case-sensitive filesystem would not follow them.

Stated without a log of its own (review N11; each is a plain statement of the code, not rerun here):

- **Binary assets:** any file containing a NUL byte makes `notes.install_tree` fail with `unsupported Unicode escape sequence`, because the index stores every body as JSON text (the reviewer reproduced it at `7417899`). `asset-move` holds for text assets only.
- **Unresolved-conflict status is not bound to *P*.** Conflict receipts do not advance the Atlas position, so a conflict recorded between planning and submit is not detected and the note is rewritten. Its candidate is still preserved by Sync.
- **Pre-commit crashes and refused submissions leave orphan bytes** in hub objects. They are retained, not collected; the Sync prototype has no GC.

Other limits:

- **The boundary holds by convention.** `sync.feed()` events carry whole hub trees through `indexStep` as opaque values, and `interface-boundary` is a string grep.
- **Busy Atlas (Q61).** Any accepted change anywhere refuses the batch. A replica that syncs steadily can starve moves; the user sees "the Atlas kept changing, try again". This is unmeasured beyond the churn test.
- **Shortcuts.** Two are labelled `shortcut:` in code: the YAML subset validator, and the waiting caller driving the index worker. Three are not labelled:
  - single-line inline parsing;
  - the suggestion read is a separate statement from the index snapshot (same generation);
  - the index re-evaluates every pending suggestion on every commit.
- **Sync prototype limits inherited:**
  - ASCII `[A-Za-z0-9_.-]` names for moved and created entries (Unicode, space and backtick names exist only as seeded files);
  - whole-tree JSON;
  - a serialized harness;
  - SIGKILL, not power loss.

### Corrections to the second write-up (review overclaims 1–6)

1. "The unset-variable fallback is never reached from this directory" and "can never reach a container": false for `notes-move.mjs --worker`. The guard now sits in `sync-batch.mjs`, which every entry point loads, and four entry points are checked.
2. "All N affected links repaired" for retarget counted only what the virtual-tree diff still found, so a recorded link could be dropped (B1). Retarget is now record-driven, and every recorded link ends rewritten, correct, no longer there or listed.
3. Q60 was stated without the interior-dot-segment case (B3, now fixed) and without the disagreement case (N9, now a stated limit).
4. "the production spec can adopt directly": three rows rested on Q62 alone, without saying so. They now carry a `notes` field, and the text above says what adoption needs.
5. The rebuild limit's log did not assert the switched link. It now does.
6. "Repeating it replans and returns the same kind of answer": that does not hold if the id was reused in between. *Recovery*, item 5, now states exactly what a no-commit outcome reserves (nothing), and the reuse case is caller error.

### Corrections to the first write-up

The first report and README overclaimed in eight places, corrected in the second pass. In short:

- preservation (indented code, HTML and `%%` comments, math and YAML comments are rewritten);
- "every link it contains";
- batch conflicts;
- the retarget rule;
- outcomes that threw;
- "All" when items were listed;
- `asset-move` (text assets only);
- `byte-preservation` (code spans and fenced blocks only).

## Untested

- macOS and default case-insensitive APFS;
- a real Atlas or real notes;
- replica delivery of repaired notes to devices with unsynced edits (these should become ordinary Sync conflicts; not exercised);
- power loss and database-server crashes;
- a production CommonMark/YAML parser;
- the Unicode/case path contract beyond these fixtures;
- concurrent index workers;
- recovering suggestions after a rebuild (Q66 accepts the loss; replay from a cursor before the commit is not implemented);
- binary assets (see *Limits*);
- link forms the parser does not recognise, under the property test (it generates only recognised forms);
- performance at Atlas scale, and the per-commit cost of re-evaluating many pending suggestions.

## Requirements for production

1. **Two Sync capabilities.**
   - A position-conditional batch: a known-identity move plus conditional content edits, admitted only at `atPosition`, otherwise refused with `position-changed` and no receipt.
   - An opaque caller `intent` stored with the receipt and returned on lookup.

   Sync's conflict listing must name entries from batch receipts as well as single edits.
2. **The parser acceptance file.** [parser-acceptance.json](parser-acceptance.json) holds 17 rows (`required` results) that a production parser must pass, alongside ADR-0013's fixtures. Three of them need an ADR-0013 line first (see *Parser acceptance rows*).
3. **The outside-move record and its rules (Q65).**
   - The record: when a commit removes a non-empty file paired uniquely with an identical creation, the index stores inbound and own links (note id, content revision, span, spelling, target, file-relative flag). It is stored in the same transaction as the commit.
   - The four rules: recorded links only, the earlier suggestion owns a link (by the pin definition, G10, so the claim survives a change to the note), managed moves list pending links, and one all-or-nothing batch for `retarget` with no argument.
   - **The confirmation names what was shown (G11; ADR-0004 binds an approval to what was reviewed).** `suggestions` returns the index position it was read at. `retarget` with no argument carries that position as caller input in its request. It applies only suggestions recorded at or before it, saying how many newer ones it left, and follows only resolved pairings recorded at or before it, listing a link that would follow a later one. A position above the index's position is refused.
   - `dismiss`, and permanent disappearance once nothing is left. A dismissed suggestion's links become ordinary links, and a pairing with nothing recorded is never shown and cannot be rejected, yet is followed (G3; see *Limits*).
   - **Candidate requirement (L2):** a rewrite of another link in a note, by a managed move or a single-suggestion retarget, strands that note's recorded links as review items. `retarget` with no argument first avoids it. A production index could carry the record across Notes' own rewrites, because Notes knows the spans it replaced. The "All N" of such a managed move is about that move's links only.
   - The owner should confirm or overrule supervisor defaults G1–G7 and G9–G11.
4. **Rebuild (Q66).** An explicit rebuild names the pending suggestions it will forget and needs confirmation.
5. **The outcome vocabulary.**
   - Outcomes: `moved` / `retargeted` with all N repaired (qualified by what the parser recognises); with N repaired and M listed; `not-moved` / `not-retargeted` with a reason; `rejected`; `unknown`.
   - The not-moved, rejected and review reason lists above.
   - The recovery rule: same id and same input returns the original outcome, including when a retry overtakes the original. Outcomes that commit nothing reserve no id: an operation identity is bound only by a commit, and an outcome that commits nothing is replanned when repeated (L5).
6. **The convergence properties P1–P8** as a standing randomised test against the production implementation, with link forms from the production parser. P6 in the stronger form: a link a pending suggestion claimed before a retarget is never rewritten to a file other than that suggestion's target, even when that rewrite resolves the suggestion. P8: a retarget at a position never rewrites a link to a file that entered through a later pairing, and changes no later suggestion's state. The generator should include no-argument retargets at stale positions.

## Files and running

- [links.mjs](links.mjs): pure parse, resolve, generate, the managed-move diff and the record-driven retarget plan.
- [notes-move.mjs](notes-move.mjs): the Notes runtime (index worker, move, the record, suggestions, retarget, dismiss, rebuild).
- [notes-move.sql](notes-move.sql): `notes` worker and suggestions tables, with the record.
- [sync-batch.mjs](sync-batch.mjs): the Sync interface and the socket guard.
- [harness.mjs](harness.mjs): test seed and oracle (direct Sync table access, test only).
- [parser-acceptance.json](parser-acceptance.json).
- [scenarios.mjs](scenarios.mjs), [property.mjs](property.mjs), [run-all.sh](run-all.sh), [check.sh](check.sh), [pg.sh](pg.sh), [try-it.sh](try-it.sh) / [try-it.mjs](try-it.mjs).
- [fixtures/obsidian-probe](fixtures/obsidian-probe/PROVENANCE.md).

Toolchain: `nix shell github:NixOS/nixpkgs/f9a75f41be3a74eab55d3a7679d34ad6cc0da977#{nodejs_26,postgresql_18}`. No npm packages and no containers. `pg.sh` refuses to delete anything outside `/tmp/os-notes-move-*`.
