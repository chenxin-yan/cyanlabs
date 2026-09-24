---
status: accepted
---

# Forgiving Notes metadata with Obsidian-compatible document links

Notes interprets ordinary Atlas files without requiring them to become uniformly structured records. Use CommonMark as the Markdown foundation with explicit Obsidian-compatible link extensions, field-level metadata diagnostics, path-based addresses and automatic safe link repair for managed moves. This preserves the owner's writing conventions without introducing note IDs or treating malformed metadata as lost content.

The owner confirmed this contract in [Notes Module: metadata schemas and link semantics](https://github.com/chenxin-yan/os/issues/25). Compatibility details and the move-repair protocol remain explicit follow-up decisions, not implemented guarantees. [ADR-0011](0011-notes-consistency.md) continues to own save acknowledgement, accepted-state browsing, index freshness and recovery; [ADR-0004](0004-sync-semantics.md) owns file authority and preservation.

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

Use CommonMark link/image syntax plus documented Obsidian extensions: wikilinks, display labels, heading/block subpaths and embed references. Link resolution applies to ordinary Atlas notes and assets, not only zettel. Asset links include their extensions; linking a file does not promise a native renderer for its format. A document link is neither Core's opaque Ref nor a second owner of its target's metadata.

Generate the shortest unambiguous wikilink when selecting an existing target; quote internal wikilinks in metadata. Alias selection generates a filename/path target with the alias as display text, such as `[[actual note|alternate name]]`. Preserve existing supported Markdown and wikilink forms rather than normalizing every note on save. Represent link origin (body or metadata), target spelling, subpath and resolution outcome so callers can distinguish a missing file from an unresolved heading/block.

The desired resolver is Obsidian-compatible, not a locally invented approximation. Public documentation establishes syntax and link-generation settings but not the complete precedence of handwritten paths, ambiguous basenames, case variants, alias-only targets or fragment matching. [Prototype: Obsidian link resolution compatibility](https://github.com/chenxin-yan/os/issues/33) must record a versioned, fixture-backed profile and owner-accepted divergences. Until then, do not claim that ambiguous names fail closed, that aliases are standalone targets, or that direct filesystem case rules describe Obsidian's resolver. Sync's path-containment and cross-device uniqueness rules still apply.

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

[Prototype: safe Notes move and link repair](https://github.com/chenxin-yan/os/issues/34) must select the concrete affected-set, acknowledgement, crash/retry and partial-failure contract against the Sync safety prototype and link-compatibility profile. A lagging index is not proof of a complete repair set; a move plus several note rewrites is not implicitly atomic. Automatic repair is accepted intent, not a promise that the existing single-operation contract already implements it. If it cannot preserve work, return to the owner rather than silently weakening safety.

## Trade-offs and verification boundary

The owner chose valid-field recovery over whole-note rejection, known schemas over generic property queries, familiar wikilinks over standards-only Markdown, and paths plus repair over permanent IDs. CommonMark specifies syntax, not vault-wide name lookup or automatic rename semantics; explicit extensions are an interoperability cost, not vendor-owned storage. The [research brief](../research/obsidian-link-semantics.md) separates documented behavior from untested cases.

Future implementation checks must cover malformed YAML and partially invalid fields without stale metadata; draft/freeform discovery; unknown-field preservation; wrong-role and cyclic Topic links without losing ordinary backlinks; prospective targets before/after creation; link compatibility fixtures; and move repair under stale indexes, concurrent edits and restart. These are acceptance scenarios, not tests run here. Rich-text rendering, unsupported-content preservation and autosave remain with [Prototype: rich-text Markdown fidelity and draft-safe autosave](https://github.com/chenxin-yan/os/issues/27), which consumes the compatibility profile. No Obsidian plugins, Bases/Canvas implementation, real-data migration or production parser is delivered by this decision.
