# Disposable Markdown fidelity prototype

Question: does source-backed live preview preserve ordinary Markdown and make draft/save uncertainty understandable? This is evidence for [Prototype: rich-text Markdown fidelity and draft-safe autosave](https://github.com/chenxin-yan/os/issues/27), not a production Surface. The owner accepted the source-backed editor direction after a desktop-only trial; the ticket holds the decision and remaining implementation gates.

## Run

From this directory:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open `http://127.0.0.1:4317`. Alternatively open the generated **single self-contained `prototype.html`** directly. No CDN or remote dependency is used by the page. File-URL browser storage behavior varies: the page reports rejected storage, and a loopback origin is preferable for recovery experiments.

Use synthetic content only. Scratch browser storage has the prefix `OS-PROTOTYPE-markdown-v1-`; **Reset all scratch data** deletes the retained drafts/mock hub. Export makes a UTF-8 text download. Nothing reads or writes the owner's real Atlas. The mock hub itself uses browser storage so response-loss/reload experiments can recover an outcome; this is not evidence for real Sync durability.

## Try with the owner

Use the guided experiments and visible source comparisons:

- Edit ordinary prose, frontmatter, a table and a code fence. Select formatted lines to reveal source. Test undo/redo, paste, selection and link/embed editing. Frontmatter remains raw, without a YAML serializer or structured controls.
- Open **Mixed newlines**; change only `THIS`, export, and inspect the original spelling, BOM, CRLF/LF and trailing whitespace. Merely opening or changing display mode submits nothing.
- Hold a save response, type more, and release it. New typing must remain unsaved. One outstanding request per note is permitted; switching notes preserves the submitted snapshot.
- Lose a response after acceptance, type more, reload, then reconcile the original operation. No fresh request should be sent to recover the original outcome. Remaining dirty text requires deliberate Resume.
- Edit offline while another device changes/deletes the accepted note. Reconnect and review without silent merging. Keeping the draft deliberately uses the reviewed revision; another change after review must still conflict.
- Fail the index after acceptance: the note stays saved. Recovering the index submits no write.
- Refuse draft storage: the page must say memory-only, stop autosave and offer export. No promise of recoverability after a browser rejects persistence.
- Open **Hostile** and **Remote resources**. No authored HTML or remote resource is installed in the DOM. Unsupported source remains editable, not executable.
- Try the generated page in the owner's actual desktop/phone browsers. Record device/browser versions and test IME, autocorrect, composing while autosave is due, paste, selections across preview widgets, navigation and reload. Desktop automation and a narrow viewport do not replace this check.

The proposed 750 ms idle delay, 250 ms mock response and one-request rule are visible experiments. The production 30 s unknown-outcome timeout is compressed to 250 ms in the lost-response scenario; no real HTTP timeout is measured. There is no unload-time write/replay queue.

## Candidate and bounded support

Exact direct versions are in `package.json`, the complete dependency graph in `pnpm-lock.yaml`. The page uses CodeMirror 6, with the original text as authority, `EditorState.lineSeparator.of('\n')`, and decorations—not Markdown parse/serialize—for presentation. The source comparison is in `tooling-research.md`. Milkdown/ProseMirror was rejected as the spike's save authority on pipeline evidence; no runtime Milkdown comparison was performed.

- Preview: CommonMark headings/emphasis, lists/checklist markers, code styling, a bounded table renderer, wikilinks, fixed safe raster image and read-only note/heading excerpt fixtures. Table cells are plain text; code fences retain their literal source styling.
- The fixed reference/excerpt table is deliberately **not a Notes resolver**. It demonstrates presentation without duplicating the resolver contract in ADR-0013. Only the named synthetic targets resolve. No automatic link repair, recursive transclusion, actual upload/asset decoding or download service is implemented.
- Known unsupported math/callouts/footnotes/highlights/block references, HTML/comments, reference definitions and unclosed frontmatter use whole-note source fallback. A 64 KiB ceiling bounds full parsing for live preview; larger documents remain source-editable. This conservative detector has false positives and cannot identify every arbitrary extension. Undetected extensions remain literal text; source is never serialized from the parser, so unsupported presentation does not authorize deletion.
- Only valid Unicode strings/UTF-8 fixtures were exercised. There is no arbitrary-byte file importer, encoding converter or invalid UTF-8 repair. The owner chose to refuse text editing and offer unchanged downloads for files that cannot losslessly round-trip as UTF-8. That accepted boundary is not implemented or verified by a file importer here.
- All note content is installed through text/decorations, not authored HTML. The single PNG is an embedded known fixture, never an authored URL. No HTML renderer/sanitizer or raw active-document URL exists to escape into. External/unsupported targets are inert labels, not a fully implemented link-navigation Surface.
- No real Notes API, Sync engine, index, TanStack Query cache, polling, admission middleware, provider, Svelte integration, production performance or Nix packaging is verified. Node 26.10.0/pnpm 12.3.4 were the local prototype tools, not a certification of the selected Node-LTS stack.

## Evidence commands

```sh
pnpm check
pnpm build
# With pnpm start already running; use a working installed Chromium executable.
CHROMIUM_PATH=/path/to/chromium node browser-check.mjs
CHROMIUM_PATH=/path/to/chromium node review-check.mjs
```

`check.mjs` includes a negative control showing that default CodeMirror newline handling changes mixed source, then disk-byte comparisons under the explicit separator and bounded protocol assertions. These probes were written after the disposable implementation, not run as a test-first development loop. `browser-check.mjs` records browser checks and exact browser version in `browser-results.json`; it also produces `screenshot.png`. `review-check.mjs` exercises the note-switch/late-response and editor-versus-base regressions discovered by independent review; these went red before their fixes. Generated HTML/results/screenshots are excluded from commits; rerun them from the pinned source.

No lint/typecheck convention exists for this plain-JavaScript disposable asset. Bundle compilation, Node assertions and browser execution are its explicit gates; no project production gate is claimed. Owner reaction: “yeah I think its good”, followed by explicit desktop-only trial evidence and approval of lossless UTF-8 editing with unchanged-download fallback for other encodings. Actual phone/IME and production integration gates remain unverified.
