# Disposable web navigation comparison

Question: which shared navigation and page composition should connect Today and the five Modules on desktop and phone?

Tracking decision: [Prototype: web navigation and desktop/phone composition](https://github.com/chenxin-yan/os/issues/36). The owner accepted sidebar navigation with **OS** as home and no Today sidebar entry, plus the same sidebar behind a phone menu. Visual designs and detailed page/pane composition were not accepted; they continue in [Prototype: Today and Notes layouts within the sidebar shell](https://github.com/chenxin-yan/os/issues/37). This branch contains only disposable evidence, not the production web Surface.

## Run

From this directory: `node serve.mjs`, then open <http://127.0.0.1:4336>.

Or open `prototype.html` directly. No build, install, external resources, providers or persistence. The server serves only this HTML, on loopback. Its relaxed inline-script/style policy is for the disposable prototype, not the accepted production CSP. There is no production build or production switcher path.

## Comparison

Three structurally different variants on one page, selected by `?variant=A`, `B` or `C`. The floating bottom switcher and left/right arrows cycle variants; arrows do not intercept text fields or open dialogs. The active route and variant remain in the URL, not draft text.

| Variant | Desktop | Phone | Trade-off |
| --- | --- | --- | --- |
| A: Sidebar + OS home | OS links home; sidebar contains only Modules. Original sample panes remain for context, not as approved layouts | OS links home; Menu opens the same Module-only sidebar | Accepted navigation structure only; page/pane composition and appearance remain undecided |
| B: Tabs + focused pages | Horizontal Module tabs; one centred folder/editor page; Calendar strip before Task columns on Today | Today/Tasks/Notes bottom navigation, other destinations under More; Calendar follows Tasks | More document width; frequently used phone destinations are one tap, others require More |
| C: Rail + on-demand navigator | Compact icon-and-label rail; folder picker on demand; wide editor; Calendar in a side panel | Current Module picker at the top; single-column pages | More content space; Atlas context and phone destinations require opening a picker |

Shared constraints: Today is home, Tasks distinguish planned dates from deadlines with separate overdue work, Project navigation is inside Notes, capture explicitly chooses Task/note/file, search stays Module-scoped, Sync conflict access stays visible. Calendar partial failure and stale Sync observation must not read as empty/current. No planning workspace or new Module.

### Visual plan

Use a quiet blue-grey working Surface rather than promotional dashboard chrome: paper `#ffffff`, canvas `#eef2f6`, ink `#243444`, muted text `#546679`, action blue `#254f9c`, warning text `#7d4310`. Avenir Next/Segoe UI/local sans-serif keeps controls and writing readable without external font requests. Source uses the system monospace face. Left alignment, task-list density and explicit date labels matter more than decoration.

```
A  Modules | Today Tasks | Calendar       Notes: Modules | folders | editor
B  Modules across the top                Notes: top tabs / folder OR editor
   Calendar strip / overdue + today
C  rail | Tasks             | Calendar    Notes: rail | wide editor + folder picker
```

Brief review: the variants differ in persistent navigation, folder context and content hierarchy, not palette. Avoid repeated dashboard cards; C's Calendar enclosure separates a partially available provider section. The prototype switcher is deliberately distinct from proposed OS navigation and consumes extra phone space that production will not need.

## Try

1. Compare Today across all three variants. Toggle a Task; the Calendar Block remains unchanged. The demo date is fixed, not your actual clock.
2. Open Notes, then `Field notes.md`. Switch source mode, type, change variants and navigate away/back. Text survives in memory only, not reload.
3. Try simulated saved/index-pending, conflict, unknown-outcome, disconnected, storage-refused and source-fallback states. These controls select presentations; they do not implement the production state machine.
4. Open capture from each page; compare Task versus note/file destinations. Simulate Create never creates or uploads anything.
5. Open Sync, then return to Notes; inspect phone navigation at a narrow viewport or on an actual phone using an explicitly arranged access path.

The Notes editor is a **layout stand-in**, not CodeMirror and not new editor-fidelity evidence. The accepted editor contract remains ADR-0016 in the main worktree and the separate `prototype/markdown-fidelity` evidence. Preview uses fixed synthetic text; editing uses source and cannot pretend to supply rich preview for arbitrary input. Source/recovery placement is being compared, not re-certified.

## Verification

`check.mjs` is a bounded browser smoke check, not a production suite. Reuse an existing Playwright installation:

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
CHROMIUM_PATH=/absolute/path/to/chromium \
node check.mjs
```

It opens the local HTML directly, so no server is required. Only the check depends on Playwright; the artifact does not. Actual command, browser identity and outcomes belong in `RESULTS.md`. Viewport automation is not owner acceptance or a real phone/IME test.

## Evidence boundary

Only Today, Notes folder/editor and the shared shell are representative. Tasks/Calendar/Mail destination bodies are explicitly stubs; Sync is a synthetic status sketch. The fixed file list is not a search implementation. All edits/actions are memory-only, with no autosave, provider operations, local-storage promise, file upload, offline queue, performance measurement or backend integration.

The main worktree's uncommitted ADR-0014/0016 and other spec changes were read but not copied into or changed by this branch. The owner reported a desktop-only trial and selected the phone menu in conversation. Exact hardware/browser were not reported. `RESULTS.md` separates that human evidence from automation; no real-phone acceptance is implied. Variant A reflects the accepted home/navigation correction; B/C preserve rejected alternatives.
