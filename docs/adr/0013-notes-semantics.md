---
status: accepted
---

# Forgiving Notes metadata with Obsidian-compatible document links

Notes interprets ordinary Atlas files without requiring them to become uniformly structured records. Use CommonMark as the Markdown foundation with explicit Obsidian-compatible link extensions, field-level metadata diagnostics, path-based addresses and automatic safe link repair for managed moves. This preserves the owner's writing conventions without introducing note IDs or treating malformed metadata as lost content.

The owner confirmed the semantic direction in [Notes Module: metadata schemas and link semantics](https://github.com/chenxin-yan/os/issues/25) and the heading-only compatibility profile below in [Prototype: Obsidian link resolution compatibility](https://github.com/chenxin-yan/os/issues/33). The move-repair protocol remains an explicit follow-up decision; neither this specification nor the Obsidian observations establish an implemented Notes resolver. [ADR-0011](0011-notes-consistency.md) continues to own save acknowledgement, accepted-state browsing, index freshness and recovery; [ADR-0004](0004-sync-semantics.md) owns file authority and preservation.

## Metadata and discovery

[The working specification, section 4](../../Productivity%20System%20-%20Working%20Draft.md#4-zettel) is the single definition of the Source, Idea and Topic templates, field meanings and Source statuses. Do not invent another schema in a Surface or turn freeform Project/Area notes into zettel records.

- Within zettel, exactly one `source`, `idea` or `topic` role tag determines the role. Directory names do not substitute for missing/conflicting role tags. Diagnose wrong placement rather than silently changing role or moving content. `index.md` follows the existing Topic convention.
- Only location under `ideas/drafts/` determines Idea draft state; do not introduce `status: draft`. Discovery includes drafts. Moving a file changes location-derived facts, not its authored role tag.
- Outside zettel, frontmatter is optional and no role template is enforced. Interpret valid common `aliases`/`tags` and internal links without making a freeform note a Source merely because it carries a `source` tag.
- Preserve unknown properties without treating them as errors. Provide typed interpretation and filters for the agreed fields, not a generic custom-property query engine. The filename remains the note title; an unknown `title` property does not override it.
- Validate fields independently. A Source with valid role/topics and invalid status remains discoverable by the valid fields; its status is unavailable with a diagnostic, not its previous indexed value. Missing required keys are diagnostics, not invented defaults; an explicitly empty list and an invalid/missing value are distinguishable. Valid list entries remain usable while invalid entries are diagnosed.
- Unparseable YAML supplies no trusted frontmatter fields for that revision. Preserve readable content and file/path discovery; extract body links only where the body can be identified independently and reliably. Never guess metadata from malformed text or carry forward obsolete values. Diagnostics belong to the observed revision and do not halt later indexing.

Raw Markdown edits remain saveable under normal revision checks even when semantically incomplete or malformed. Structured field controls reject invalid values/relationships they introduce, without requiring unrelated metadata to be repaired first. Templates produce the complete defined key set; editing an existing note does not silently insert defaults, coerce types or remove unknown properties. A structured edit must not reinterpret unparseable frontmatter as an empty mapping and overwrite it; expose the problem for source correction.

## Document links, not stable note identities

Use CommonMark link/image syntax plus explicit Obsidian extensions: wikilinks, display labels, heading subpaths and note/heading/asset embed references. Obsidian block IDs, block links and block embeds are out of scope: preserve their source text as unsupported content, but do not generate, resolve, transclude or repair them. This does not exclude ordinary Markdown paragraphs or code blocks. Link resolution applies to ordinary Atlas notes and assets, not only zettel. Asset links include their extensions; linking a file does not promise a native renderer for its format. A document link is neither Core's opaque Ref nor a second owner of its target's metadata.

Generate Obsidian's basename-or-full-Atlas-root-path wikilink when selecting an existing target: omit `.md` where unambiguous, use the basename only when unique across Atlas under the lookup comparison, otherwise the full path. Verify that the emitted target resolves back to the selected file; retain an explicit extension when omission would select another file. This is the selected meaning of “shortest unambiguous”, not a shortest-suffix optimization. Keep asset extensions; quote internal wikilinks in metadata. Alias selection generates the actual filename/path with the alias as display text, such as `[[actual note|alternate name]]`; handwritten alias-only destinations are not identities. Preserve supported existing Markdown and wikilink forms rather than normalizing every note on save. Retain origin (body or metadata), authored spelling, display text, fragment and distinct file/fragment resolution outcomes.

### Selected link compatibility profile

The bounded probe used **Obsidian 1.13.7, Linux x86_64/ext4, Electron 43.6.0**, a synthetic vault and isolated settings. The owner accepted these deliberate differences: real directory boundaries instead of string-prefix proximity, ambiguity rather than order-dependent ties, strict relative paths without fallback, and no block-reference support. This is a versioned Notes contract, not a promise to reproduce every Obsidian implementation quirk. [The research brief](../research/obsidian-link-semantics.md) and the compatibility ticket point to the observations and disposable assets.

**File lookup:**

1. Parse syntax before lookup. Normalize comparison text to NFC and locale-independent lowercase, without changing authored bytes or labels. URL-decode CommonMark destinations once; do not URL-decode wikilink destinations. `.md` is optional for notes; assets require their extension. An explicitly named existing file extension takes precedence over trying the same spelling with `.md` appended. External URLs are not Atlas lookup requests. Sync's containment, representability and cross-device uniqueness rules still apply.
2. Empty file part with a heading means the source note. Leading `./` or `../` is strictly source-directory-relative: normalize dot segments, require an exact target, and never fall back to another file. Escaping Atlas is invalid, not a search request. Leading `/` means an exact Atlas-root path, never a machine filesystem path. Other spellings containing dot segments are not shorthand search paths.
3. For an ordinary non-relative spelling, an exact Atlas-root path wins. Otherwise match complete trailing path segments, including the filename. Prefer candidates in the source directory or its descendants; `B` does not include `Beta`. Within the preferred group (or all candidates if none are in that subtree), prefer the shortest normalized full path, measured in UTF-16 code units. A unique best candidate resolves; equally ranked candidates are **ambiguous**, not ordered by discovery, directory enumeration, lexical name or modification time. No candidates means missing. The source directory is the root for root-level notes.
4. Recompute after file creation, deletion or moves; a previously unique shorthand can change meaning or become ambiguous. No persistent link identity or invisible pinning is introduced. Expose the current outcome and candidates; never use an ambiguous link as a valid typed relationship or guess its repair target. Adding a root-level exact target can still supersede contextual shorthand under the explicitly retained root precedence.

**Headings only:** resolve the file and heading separately. Support same-note and chained heading fragments, including their CommonMark link forms. Match headings case-insensitively after NFC normalization and Obsidian-style heading normalization: replace the ASCII punctuation characters U+0021, U+0022, U+0023–U+0026, U+0028–U+002C, U+002E–U+002F, U+003A–U+0040, U+005B–U+005E, U+0060 and U+007B–U+007E, plus line breaks, with spaces, collapse whitespace and trim. Hyphens, underscores and apostrophes remain significant; do not substitute a GitHub-style slug algorithm. For a chain, use the first complete matching chain in document order, with each subsequent component inside the preceding heading's section. An earlier incomplete chain does not hide a later complete one. No complete chain means an unresolved heading, not a missing file or an invented passage. Repeated single headings use the first match; no generated numeric suffix such as `-1` is implied. Ignore empty components between `#` separators. For generated heading text, replace link-breaking colon/hash/pipe/caret/backslash/newline characters and the sequences `%%`, `[[`, `]]` with spaces, then collapse whitespace and trim; retain punctuation that does not break the link. Generated fragments must resolve back to the intended heading under this profile; if a repeated heading cannot be distinguished by a chain, expose that limitation rather than inventing an ID or linking another passage. A recognized unsupported block fragment stays unsupported even if its file exists.

**Missing targets and repair:** retain prospective targets for referring-note discovery without creating files merely on write, parse or indexing. Explicit creation uses the authored folder path, or the configured new-note location for an unqualified name; do not create a different file to resolve ambiguity. Once a target exists, recompute resolution and typed relationships. Source moves, target moves, folder descendants, quoted metadata, headings and supported assets all belong to the safe-repair affected set. Preserve unrelated bytes and existing supported syntax/labels; do not inherit Obsidian's whole-frontmatter reformatting or conversion of portable relative Markdown into vault-lookup shorthand. External file/folder changes being detected is not proof of identity or permission to repair. The separate safe-move decision owns completeness, concurrent writes and recovery.

Concrete acceptance fixtures (expected **Notes** outcomes, including deliberate divergences):

| Files / source | Authored link or action | Expected outcome |
| --- | --- | --- |
| `Target.md`, `A/Target.md`; source `A/Source.md` | `[[Target]]` versus `[[./Target]]` | Root target versus A target. |
| Only `A/Target.md`; source `B/Source.md` | `[[./Target]]` | Missing, not fallback to A. |
| `A/Unique.md`, `B/Unique.md`; source `B/Source.md` | `[[Unique]]` | B target; adding B can change the previous A result. Generated link to A is `[[A/Unique]]`. |
| `Beta/Tie.md`, `Zeta/Tie.md`; source `B/Source.md` or `RootSource.md` | `[[Tie]]`, before/after restart | Ambiguous in both cases; B is not Beta. |
| `Deep/One/Leaf.md`, `Deep/Two/Leaf.md` | Select One's Leaf; handwrite `[[One/Leaf]]` | Generate `[[Deep/One/Leaf]]`; handwritten unique suffix resolves. |
| `A/MixedCase.md`, `A/Café.md`; source `A/Source.md` | Case variants; decomposed `Café` | Resolve by normalized comparison on every supported platform, not native filesystem case rules. |
| `A/Space Note.md` | `[label](Space%20Note.md)` versus `[[Space%20Note]]` | Decoded Markdown target resolves; literal wikilink target is missing. |
| `A/Unique.md` has alias `AliasOnly`; `B/Collision.md` exists and Collision is also an alias | `[[AliasOnly]]`, `[[Collision]]` | Missing alias-only target; actual Collision file resolves. |
| Heading `Hello, World!` | `#Hello World`, `#hello-world` | First resolves; second is unresolved. Markdown percent encoding is decoded before heading lookup. |
| Repeated Repeat headings; Parent/Child and Other/Child sections | `#Repeat`, `#Repeat-1`, `#Other#Child` | First Repeat; unresolved; Child under Other. |
| Any note containing `^block-id` | `[[Note#^block-id]]`, corresponding embed or Markdown link | Unsupported block syntax, preserved; no block navigation, transclusion or repair. |
| Missing `Topics/Future Topic.md` | Write link, then explicitly create target | No file on write; unresolved target remains discoverable; creation allows re-resolution. |

CommonMark syntax does not guarantee identical navigation in ordinary Markdown tools. File-relative `.md` links remain the portable form; vault-wide basename lookup, root-path interpretation, wikilinks, chained headings and note embeds require extensions. CommonMark itself defines no heading-anchor algorithm. No additional export conversion or renderer is selected.

No Notes frontmatter IDs, opaque Notes Refs or permanent note URLs are required at v1. Current paths address notes and files; copied OS URLs may break after a move. An existing `id` property is preserved as ordinary uninterpreted metadata, not a lookup key, so duplicate values do not create identity ambiguity in Notes. Sync's internal entry identity remains separate and does not become a public note address. This supersedes ADR-0001's lazy frontmatter-ID requirement.

## Relationships and prospective Topics

Body and metadata links contribute to derived outbound links and backlinks. Backlinks remain queries, never another stored authority or a property to maintain in the target. Preserve ordinary link information even when its use as a typed relationship is invalid.

- `topics` and `parents` refer to Topics. A resolved target with a different or unavailable role yields a relationship diagnostic, not a valid Topic edge. Missing prospective Topic links remain discoverable by their authored targets; writing a link does not create a file or an obligation to create one.
- Topic parents can be multiple. Diagnose self-parenting and cycles, excluding self-edges and edges participating in cycles from valid broader-Topic relationships rather than arbitrarily choosing a winner. Preserve those authored links and their ordinary backlinks. Structured controls reject known-invalid relationships; raw edits can still save them with diagnostics.
- Idea `sources` can point to contributing notes/records outside zettel; do not require a Source role or copy the target into zettel. Source `references` retain their existing URL, local-file-link and bibliographic-text meanings; ordinary citation prose is not a broken internal link.
- When a target appears, disappears, changes role, or moves, recompute affected derived resolution/relationship diagnostics under ADR-0011. Do not rewrite authored metadata merely to make an index query succeed.

## Small query contract

Through the same Notes interface on every Surface, provide:

- Accepted file reads and immediate directory browsing, including empty directories, independent of the index. Projects remain the folder convention in ADR-0001, not a registry.
- Name/alias and note-body text search, with bounded results and optional path scope. Freeform notes and malformed-metadata files remain discoverable; drafts are included unless explicitly filtered out. This is Notes text search, not asset-content extraction or cross-Module search.
- Filters over valid known metadata: role, Source status, Idea draft state, tags, creators and the defined relationship fields. Missing/invalid values do not masquerade as matching valid values; diagnostics make omissions inspectable.
- Direct outbound links/backlinks, Topic relationships, referring notes for prospective/unresolved targets, and per-file diagnostics. A reference in body text does not automatically become a `topics`, `sources` or `parents` property.

All indexed results use ADR-0011's coherent snapshot/freshness and optional minimum-position contract. Keep query capabilities bounded; no arbitrary query language, custom-property engine, graph visualization or semantic AI search is selected. Exact interface encoding, search ranking and pagination mechanics do not establish additional domain semantics or a latency guarantee.

## Automatic move repair: intent and safety gate

Notes should automatically repair affected internal document links for OS-managed file/folder moves and renames. Include inbound links and relative links inside moved notes whose base path changes. Repair document meaning through Sync's conditional operations; Sync never parses Markdown or scans another Module's meaning. Do not repair copied external OS URLs or external systems.

Never overwrite concurrent edits or claim every link was repaired when some rewrites failed. External moves permit automatic repair only when identity is established; uncertain observations remain unresolved for review, not guessed from names/content. Handle edits already made by an external editor without duplicating or undoing its repair.

[ADR-0022](0022-notes-move-and-link-repair.md) now selects the concrete affected-set, acknowledgement, crash/retry and partial-failure contract, from [Prototype: safe Notes move and link repair](https://github.com/chenxin-yan/os/issues/34). The rest of this paragraph is the gate it had to pass. A lagging index is not proof of a complete repair set; a move plus several note rewrites is not implicitly atomic. Automatic repair is accepted intent, not a promise that the existing single-operation contract already implements it. If it cannot preserve work, return to the owner rather than silently weakening safety.

## Trade-offs and verification boundary

The owner chose valid-field recovery over whole-note rejection, known schemas over generic property queries, familiar wikilinks over standards-only Markdown, and paths plus repair over permanent IDs. CommonMark specifies syntax, not vault-wide name lookup or automatic rename semantics; explicit extensions are an interoperability cost, not vendor-owned storage. The [research brief](../research/obsidian-link-semantics.md) separates documented behavior from untested cases.

Future implementation checks must cover malformed YAML and partially invalid fields without stale metadata; draft/freeform discovery; unknown-field preservation; wrong-role and cyclic Topic links without losing ordinary backlinks; prospective targets before/after creation; link compatibility fixtures; and move repair under stale indexes, concurrent edits and restart. These are future Notes implementation checks; the bounded Obsidian observations do not run or certify them. [ADR-0016](0016-notes-editor-fidelity.md) selects source-backed live preview, unsupported-content preservation and autosave against this compatibility profile; its synthetic preview lookup is not a verified Notes resolver. No Obsidian plugins, Bases/Canvas implementation, real-data migration or production parser is delivered by this decision.
