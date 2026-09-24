# Obsidian link semantics: documented baseline and verification gaps

Evidence for [Notes Module: metadata schemas and link semantics](https://github.com/chenxin-yan/os/issues/25) and [ADR-0013](../adr/0013-notes-semantics.md). This is documentation research, not an Obsidian runtime test or a complete resolver specification. The initial researcher hit a Firecrawl rate limit; a replacement read its complete saved fetch log without further network requests. Failed fetches and forum/search snippets are not evidence for the claims below.

## Standards boundary

[CommonMark 0.31.2](https://spec.commonmark.org/0.31.2/) specifies Markdown parsing, including links, images and destinations containing fragments. It does not supply a note-library resolver, wikilinks, vault-wide basename lookup, automatic move repair or Obsidian block references. [Its reference](https://commonmark.org/help/) shows ordinary `[label](destination)` and `![label](destination)` forms. A portable syntax foundation does not eliminate the need to specify Notes extensions or heading-anchor behavior.

## Documented Obsidian behavior

| Area | Supported statement | Primary source |
| --- | --- | --- |
| Link forms | Both wikilinks and Markdown links are accepted, with `.md` optional for note targets. Folder examples use vault-root paths and `/`; Markdown destinations are URL-encoded. | [Internal links](https://help.obsidian.md/links) |
| Generated paths | Settings offer shortest unique path, relative to current file, or full vault-root path. Wikilink versus Markdown generation is another preference. These are generation rules, not a full specification for resolving handwritten ambiguous links. | [Files and links settings](https://help.obsidian.md/settings#Files%20and%20links) |
| Aliases | Selecting an alias inserts a real filename target with display text: `[[Artificial Intelligence\|AI]]`, not `[[AI]]`. This establishes generated storage, not the runtime behavior of manually typed alias-only targets. | [Aliases](https://help.obsidian.md/aliases) |
| Fragments | Heading links include `[[Note#Heading]]` and same-note `[[#Heading]]`; chained headings and `[[Note#^block-id]]` are documented. Block references are Obsidian-specific. | [Headings and blocks](https://help.obsidian.md/links) |
| Assets and embeds | Non-Markdown file targets include extensions. `!` embeds a target; examples include notes, blocks, images with size suffixes and PDFs with page fragments. Codec/native-rendering support varies. Showing all file types permits linking otherwise unsupported extensions without promising a renderer. | [Embeds](https://help.obsidian.md/embeds), [file formats](https://help.obsidian.md/file-formats), [settings](https://help.obsidian.md/settings#Show%20all%20file%20types) |
| Missing notes | Creating a missing target with an explicit folder path uses that path rather than the default new-note location. This does not establish that merely typing the link creates the file. | [Internal links](https://help.obsidian.md/links), [creation settings](https://help.obsidian.md/settings#Default%20location%20for%20new%20notes) |
| Rename updates | With automatic updates enabled, Obsidian updates internal links on rename. Disabling the setting means prompt, not never update. | [Automatic updates](https://help.obsidian.md/settings#Automatically%20update%20internal%20links) |
| External changes | Obsidian refreshes the vault after external edits/file-manager changes. That statement does not guarantee link rewriting for every external rename. | [Data storage](https://help.obsidian.md/data-storage) |

## What the public API does and does not specify

The fetched [official declarations](https://raw.githubusercontent.com/obsidianmd/obsidian-api/master/obsidian.d.ts) expose these contracts:

- `MetadataCache.getFirstLinkpathDest(linkpath, sourcePath)` returns the best match or null, without documenting duplicate-name precedence or case rules.
- `fileToLinktext` documents filename when unique, otherwise full path. Do not conflate that helper description with the UI setting's shortest-unique-path wording.
- `generateMarkdownLink` accepts a heading/block subpath and display alias; it does not specify fragment normalization or duplicate-heading selection.
- `resolvedLinks` and `unresolvedLinks` separately represent source/destination counts.
- `Vault.getAbstractFileByPath` explicitly takes a case-sensitive, vault-absolute path with extension. This is not the same operation as link resolution.
- `FileManager.renameFile` covers rename/move with preference-controlled link updates; `Vault.rename` directs callers to FileManager to ensure updates. This distinction does not establish external-filesystem rename behavior.

The original fetch used mutable `master`; its log also records [API repository commit cc1744324150c632416857c98964f87b1574a5fc](https://github.com/obsidianmd/obsidian-api/commit/cc1744324150c632416857c98964f87b1574a5fc). No installed Obsidian version or proprietary resolver implementation was tested, and the commit metadata is not a runtime compatibility pin.

## Bounded follow-up

[Prototype: Obsidian link resolution compatibility](https://github.com/chenxin-yan/os/issues/33) owns a disposable, version-recorded vault probe of ambiguous/relative/partial paths, case and normalization, alias-only destinations, heading/block edge cases, prospective targets and managed versus external moves. Observe both stored text and opened destinations. Record deliberate divergences with the owner rather than calling guessed behavior compatible.

[Prototype: safe Notes move and link repair](https://github.com/chenxin-yan/os/issues/34) separately owns Sync-backed crash/concurrency safety. Documentation about Obsidian's rename feature cannot prove a safe OS multi-file repair protocol. No local notes, installed Obsidian configuration or production data were changed by this research.
