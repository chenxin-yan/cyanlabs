# Observed link behavior and accepted Notes differences

Obsidian 1.13.7 on Linux/ext4. See [environment and reproduction](README.md). The table records Obsidian, not a Notes implementation; owner-selected differences follow it.

| Question | Observed result | Evidence |
| --- | --- | --- |
| Root versus source folder | From `A/Source.md`, bare `Target` and Markdown `Target.md` choose root `Target.md` even with `A/Target.md` present. `./Target` chooses `A/Target.md`. Rendered clicks confirm this. | `experiment.json` path-matrix; `followup.json` rendered-click |
| Adding a duplicate | Initially `Unique` resolves to `A/Unique.md` everywhere. After creating `B/Unique.md`, the same lookup from B resolves to B. Authored source text is unchanged. | experiment unique-before/unique-after |
| Partial folder lookup | `One/Leaf` finds `Deep/One/Leaf.md`. The shortest-generation setting nevertheless emits `[[Deep/One/Leaf]]` when Leaf is duplicated. | experiment path-matrix/generation |
| Ambiguous ties | Root-source `Tie` initially selects first-created `Zeta/Tie.md`; after restart it selects `Beta/Tie.md`. Both paths have equal length. An unchanged link can therefore change destination across restart. | before-restart.json / restart.json |
| Context ranking | `Tie` from B selects `Beta/Tie.md`, even though Beta is not directory B. Runtime inspection explains the observed ranking: lowercased source-directory string prefix (not segment boundary), then shorter full path; equal lengths retain candidate order. This is an implementation observation, not a stable public contract. | experiment path-matrix; runtime `getLinkpathDest` and its comparator inspected, not copied into the prototype |
| Relative paths | Existing `./` / repeated leading `../` targets are honored. A missing `./Target` from B falls back to another candidate. `Sub/../Target` remains unresolved. Excess leading `../` never escaped the vault in this fixture. | baseline and experiment path matrices |
| Case and Unicode | Lookup is case-insensitive even on ext4; candidates in different folders remain possible. Raw API calls do not normalize NFD, but authored links and rendered clicks normalize NFD to NFC. The runtime also presents an NFD-created filename as NFC. | baseline / experiment parsed-baseline and path-matrix; followup rendered-click |
| Encoding | Markdown `Space%20Note.md` is parsed and clicked as `Space Note.md`; wikilink `Space%20Note` remains a literal unresolved target. | baseline metadata; followup rendered-click |
| Aliases | Generated alias links retain the real path and add display text. Handwritten `AliasOnly` is unresolved; `Collision` resolves to an actual filename, not the alias on another note. | baseline; experiment generation |
| Headings | Case/punctuation-insensitive heading matching in these fixtures; `Hello World` matches `Hello, World!`, but `hello-world` does not. Chained Parent/Child selects the nested heading. Repeated heading chooses the first; `Repeat-1` is unresolved. | baseline fragments |
| Blocks | Duplicate `^block-id` selects the **last** block. Uppercase `#^BLOCK-ID` also finds it. | baseline fragments |
| Missing fragments | File resolution can succeed while fragment resolution is null. Same-note headings and blocks resolve through the source note. Successful file navigation alone does not establish scroll placement. | experiment parsed-baseline and navigation |
| Prospective targets | Writing the source does not create files. Both missing spellings appear in unresolved-link discovery; opening `Topics/Future Topic` creates that explicit path and both references resolve after indexing. Unqualified creation follows root/current-folder setting. | experiment prospective and creation stages |
| Managed target/source/folder moves | Actual stored body, quoted metadata, fragment/embed and supported asset links update. Case-only target rename updates spelling. Source-relative links are rewritten when the source moves; fully qualified links change when a target folder moves. | experiment managed-move; followup source-relative-move/folder-target-move |
| Rewriting is not text preservation | Obsidian reformats a YAML inline list into a block list and converts relative Markdown links to shorter lookup-based destinations, which ordinary Markdown tools can misinterpret. Existing Notes preservation requirements should not silently inherit these transformations. | experiment managed-move; followup source-relative-move |
| External moves | An external file rename while open is detected but leaves authored links unchanged. File and folder renames performed while stopped also leave stale authored links after restart. Watcher detection does not imply automatic repair. | experiment external-open; closed-mutations.json / restart.json |
| Update preference | `alwaysUpdateLinks=false` presents a choice: Always update / Just once / Do not update. Choosing Do not update performs the rename and leaves stale source text. | followup automatic-updates-disabled; toggle-declined.json |

## Ordinary Markdown boundary

`[label](../folder/note.md)` and standard image destinations remain file-relative syntax that ordinary Markdown tools understand. Whether a fragment lands correctly still depends on the renderer's anchor convention; CommonMark does not define heading IDs. Obsidian's generated root-relative-looking `A/Unique.md` inside `A/Source.md` is not generally portable: an ordinary renderer can interpret it as `A/A/Unique.md`. Wikilinks, vault-wide basename/suffix search, aliases as suggestions, chained headings, block IDs and note transclusion require extensions. Asset addressing does not promise rendering every asset format. No claim of testing every ordinary renderer is made.

## Owner-accepted profile

The owner reviewed the observed surprises and selected:

1. Stable Obsidian-style lookup: retain exact root precedence, then source-directory and shorter-path preference, but use real directory boundaries and treat equal-ranked matches as ambiguous rather than relying on enumeration/restart order.
2. Strict explicit `./` / `../` paths with no fallback. Atlas containment still applies.
3. Obsidian basename/full-root-path generation, not shortest unique suffix generation.
4. First matching heading (first complete chain for chained headings). The owner explicitly excluded **all Obsidian block-reference support**, overriding the offered duplicate-block choice: preserve unsupported syntax, but no block IDs, navigation, transclusion or repair.

The authoritative specification and concrete Notes acceptance fixtures are recorded in ADR-0013 in the main worktree and the [compatibility decision](https://github.com/chenxin-yan/os/issues/33). This throwaway branch's pre-existing ADR files are its starting snapshot, not an updated specification. Raw JSON here deliberately retains observed block behavior as historical evidence, not a supported Notes feature.

Keep the existing Notes requirement for minimal, safe repair instead of copying Obsidian's YAML reformatting and relative-Markdown portability loss. Completeness/concurrency remain the separate safe-move decision. `results/headings.json` further checks punctuation normalization and first complete chain matching (a later Parent can supply a Child absent from the first Parent).

## Harness problems encountered

- First invocation used the main checkout's working directory rather than the throwaway worktree; no experiment ran until corrected.
- Renderer-level `require('obsidian')` is not supported; a tiny synthetic-vault plugin exposes the public API. Restricted mode initially prevented its loading; enabled only in the isolated profile.
- The first rendered-click pass could not find Markdown links below the virtualized viewport. Scrolling before querying fixed the probe; the corrected run completed.
- The restart snapshot initially had a syntax typo and did not execute. Corrected, syntax-checked and rerun successfully.

No Obsidian behavior was patched. These harness corrections are not resolver workarounds. The temporary desktop and loopback debug listener are stopped.
