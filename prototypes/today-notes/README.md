# Disposable Today / Notes design comparison

Decision: [Prototype: Today and Notes layouts within the sidebar shell](https://github.com/chenxin-yan/os/issues/37).

Owner brief: **modern, minimal, clean and aesthetic**, intended for **Svelte + [Bits UI](https://bits-ui.com)** (headless, unstyled primitives; 2.19.3 current, peer `svelte ^5.33`). Shared navigation is fixed: OS links home; Tasks, Calendar, Mail, Notes and Sync in a desktop sidebar, the same sidebar in a phone drawer. No page design has been accepted yet.

## Design plan

Each variant is a complete, self-consistent token set (color, type, radius, density) applied to the same primitives, so a winner can become the app's theme. Controls are styled through the data attributes Bits UI renders, per its [styling guide](https://bits-ui.com/docs/styling): `[data-checkbox-root][data-state=checked]`, `[data-toggle-group-item][data-state=on]`, `[data-dialog-content]`, `[data-popover-content]`, `[data-collapsible-trigger][data-state=open]`. The HTML is hand-written; no Bits UI or Svelte is installed here.

Primitive mapping: Task checkbox → Checkbox; Live preview/Source and capture type → Toggle Group; Capture, folder picker, states → Dialog; phone menu → Dialog as drawer; save/index/provider details → Popover; C's schedule → Collapsible; destination → Select. Warning color is reserved for actionable uncertainty.

| | A / Focus | B / Workspace | C / Flow |
|---|---|---|---|
| Feel | Calm app window, like Linear/Things | Dense, tool-like, like a code editor | Editorial, like a writing app |
| Canvas | Grey canvas, white inset panel | Full-bleed white, bordered panes | Pure white, no chrome |
| Accent | Indigo `#5b50e0` | Teal `#0e7c66` | Ink `#1d2330`, link blue |
| Type | Sans 14px | Sans 13px, compact | Sans UI 15px, serif headings/notes |
| Radius | 8/12px | 5–8px | 10–18px, round checkboxes |
| Today | Tasks + agenda column, now line | Hour timeline, Tasks in two bordered groups | Single column; next event collapses the schedule |
| Notes | List + document, folders on demand | Folder tree + list + document, status in toolbar | Folder view or document, one at a time |
| Capture | Sidebar bottom | Top bar | Sidebar top |

```
A  sidebar | ┌ Tasks          │ agenda ┐     Notes: sidebar | ┌ files │ document ┐
           | └────────────────────────┘                     └──────────────────┘
B  sidebar | [ timeline 8:00 ─ 18:00 ]      Notes: sidebar | tree | files | document
           | [ Overdue ] [ Today ]
C  sidebar |        Today (serif)          Notes: sidebar |   folder OR document
           |        [ Next · … ⌄ ]
           |        tasks
```

Brief review: rejected three unrelated "brands"; instead each is one coherent direction you could ship. Removed boxed dashboard cards from A/C, kept bordered panels only in B where density needs separation. Uppercase labels, gradients, and a single decorative accent were avoided.

```
A  sidebar | Tasks       Calendar      Notes: sidebar | files | document
B  sidebar | schedule                  Notes: sidebar | folders | files | document
           | overdue    today
C  sidebar | centered Tasks            Notes: sidebar | folder OR document
           | schedule button
```

Brief review: kept the owner's minimal direction across all variants rather than using three unrelated brands. Removed the earlier blue-grey panels, oversized boxed controls and repeated explanatory copy from the working canvas. Warnings remain visible where relevant; diagnostic detail and scenario selection live behind explicit controls. These are layout alternatives, not wallpaper or a component-library decision.

## Run and compare

From this directory: `node serve.mjs`, then <http://127.0.0.1:4337/?variant=A>. Or open `prototype.html` directly. No build/install required; no production build exists and none of this is on main.

Headless screenshots here had only DejaVu Sans installed, so C's serif headings render as sans in automation; your browser will use the first installed serif (Iowan/Charter on macOS, Noto/DejaVu Serif on Linux).

Use the floating bottom arrows or keyboard Left/Right to compare A/B/C. Text inputs, dialogs and modified keystrokes retain their own keys. Open Notes, try the folders button/tree, search the synthetic Notes set, and open Field notes. Source text survives navigation and variant switches in this tab, not reload. Try Capture and the **States** button for provider failure, note conflicts/uncertainty and source fallback. Status details distinguish accepted saves from indexing and stale device observations.

The editor is a **layout stand-in, not CodeMirror**. Fixed live-preview content switches to source after edits; no Markdown parser or editor-fidelity claim. All data/actions are synthetic and memory-only. No actual saves, durable drafts, provider calls, uploads, offline queue or performance certification. Capture defaults to Tasks Inbox, or Atlas `+ inbox` for notes/files, with explicit known destinations. Other Module pages are stubs.

## Verification

Reuse installed browser tooling (only the check needs it):

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
CHROMIUM_PATH=/absolute/path/to/chromium node check.mjs
```

Success criteria: all three structures preserve shared navigation; Task completion does not change Calendar; capture is explicit and scoped search stays in Notes; source text survives route/variant changes; simulated uncertainty does not claim a save; no horizontal overflow at desktop and narrow viewports; no page exceptions or external requests. Screenshots support a visual review. Automation is not actual-device acceptance.

Evidence and owner reactions will be recorded in `RESULTS.md` and the ticket. Assets remain disposable, off main on `prototype/today-notes`; no production Surface is being implemented.
