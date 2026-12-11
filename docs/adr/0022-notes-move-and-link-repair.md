---
status: accepted
---

# Notes moves repair links in one all-or-nothing Sync batch

A file or folder move made through Cy commits the move and every link rewrite as one conditional Sync batch, or nothing happens. A move made outside Cy is never repaired automatically: Notes records which links pointed at the file and offers a confirmed repair. This settles the follow-up left open by [ADR-0013](0013-notes-semantics.md), through [Prototype: safe Notes move and link repair](https://github.com/chenxin-yan/cyanlabs/issues/34). The [prototype](https://github.com/chenxin-yan/cyanlabs/blob/a29e513/prototypes/notes-move/README.md) is disposable evidence, not production code.

## Moves made through Cy

- **All or nothing.** Notes plans at an Atlas position its index has fully processed, then submits one batch under one operation identity: the known-identity move plus every rewritten note, each conditional on its revision, and the whole batch conditional on the Atlas still being at that position. If anything was accepted in between, Notes replans, retries a small fixed number of times, then reports "the Atlas kept changing, try again" with nothing moved. There is no moved-but-half-repaired state and no repair queue.
- **The repair rule is a goal, not a text patch:** a move never changes what a working link points to. Notes compares what every link resolves to before and after under ADR-0013's profile and rewrites only links whose target would otherwise change. That covers links to the moved file, relative links inside moved notes, descendants of a moved folder, quoted metadata links, headings, assets and embeds, and links elsewhere that would silently switch to another file. Only the destination text changes. Links that were already missing or ambiguous are left alone.
- **Plain Markdown links stay portable.** A `[text](path)` destination that was a correct file-relative path before the move is one afterwards, including when only the source note moves; an authored leading `./` is kept.
- **Links that cannot be repaired safely do not block the move** and are listed with a reason: unsupported block references, notes with unparseable frontmatter, notes with an unresolved Sync conflict, and links for which no verified spelling exists.
- **Outcomes are exactly:** moved with all links repaired; moved with some repaired and some listed for review; not moved, with a reason; rejected input; or unknown after a lost response, recoverable by operation identity under [ADR-0011](0011-notes-consistency.md). "All repaired" is never reported while anything is listed, and it means all links the parser recognises.
- **A lagging index cannot prove the affected set.** The move waits a bounded time for the index to cover the Atlas position, then refuses. An explicit no-repair option moves anyway and says so. Moving an empty folder needs no index.

## Moves made outside Cy

Sync records an outside move as a removal plus a creation with a new identity ([ADR-0004](0004-sync-semantics.md)), so identity is never proven and Notes repairs nothing by itself.

- **The record.** When one accepted change removes a non-empty file and creates exactly one byte-identical file (unique both ways), the index stores, in the same transaction, the links that pointed at the removed file and the removed file's own links: note identity, content revision, span, authored spelling and target. This is a derived index row, not a redirect registry or a note identity.
- **A suggestion, confirmed by the owner.** Confirming rewrites only recorded links, and only in notes still at the recorded revision; an unchanged note provably still holds exactly those links. A recorded link in a changed note is found by its authored spelling and listed for review, never rewritten. Nothing unrecorded is rewritten.
- **The earlier pending move owns a link.** A later outside move never records a link that an earlier pending suggestion still claims, including after the note changed.
- **Moves through Cy never rewrite a link claimed by a pending suggestion;** they list it.
- **One step applies every pending suggestion** in one all-or-nothing batch, so a folder moved outside Cy is repaired completely.
- **The confirmation names what was shown.** It carries the index position the suggestions were read at, applies only suggestions recorded at or before it, and follows only pairings recorded at or before it. This is ADR-0004's rule that an approval covers what was reviewed.
- **Dismissal** turns a suggestion's links back into ordinary links. An explicit index rebuild warns, then forgets pending suggestions.
- **Obsidian's own rename edits are ordinary edits.** Nothing is repaired twice or undone.

The prototype README lists eleven smaller supervisor defaults that fill gaps in these rules. They hold unless the owner overrules them.

## What this requires

- **Sync** gains two capabilities, recorded in ADR-0004: a batch that mixes a known-identity move with conditional edits, and a batch condition on the Atlas position that refuses instead of re-evaluating. An opaque caller note stored with the receipt lets Notes recover its result without a second log.
- **The production parser** must pass the prototype's [17 acceptance rows](https://github.com/chenxin-yan/cyanlabs/blob/a29e513/prototypes/notes-move/parser-acceptance.json) as well as ADR-0013's fixtures. They cover link forms the throwaway parser misses (table-escaped wikilink pipes, reference-style links, nested and escaped forms) and text it wrongly rewrites (indented code, HTML and `%%` comments, maths, YAML comments). Three rows follow the owner's decision and are not defined by CommonMark or observed in Obsidian.
- **The eight randomised properties** in the prototype become a standing test of the production implementation.

## Accepted limits

- A device holding unsynced edits to a repaired note gets a Sync conflict to review; Sync does not merge.
- A note moved and edited outside Cy in one change has no pairing, so its links are not repaired.
- While a suggestion is pending, a move through Cy or a single-suggestion repair that rewrites another link in the same note leaves that note's recorded links as review items. Applying all suggestions first avoids it.
- A link once listed for review can later follow whatever file takes the old name, without a second warning.
- After an index rebuild, a link that an outside move silently switched to a same-named file stays switched with no reminder.
- An operation identity is bound only by a commit; a request that commits nothing is replanned when repeated.

## Evidence and what it does not show

Linux only, synthetic vaults, a private Postgres and the Sync prototype's admission code. 69 scenario groups pass, including process kills at six points of a move and of a repair, lost responses, concurrent edits and renames, and a lagging, stopped, failed and rebuilding index. A seeded randomised test of eight properties found no counterexample in 3,000 sequences of moves through Cy and 3,000 of outside moves across two seeds; each property has a deliberately broken variant that fails it. Four independent reviews reproduced the runs; the last three-line fix was checked only by the supervising session.

Untested: macOS, a real Atlas, binary assets, replica delivery of repaired notes, power loss, and performance at scale. One note with 500 links was repaired in one commit in about three seconds on the prototype's slow storage path; that is not a capacity estimate.
