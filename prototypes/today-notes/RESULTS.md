# Today / Notes comparison evidence

## Human input

The owner requested **modern, minimal, clean and aesthetic** design. After the first pass they said they like the direction and plan to build with Svelte + Bits UI, asking for each variant to look like a plausible final dashboard and be internally consistent. This establishes direction, not acceptance of any variant. The accepted shared sidebar comes from the earlier navigation decision.

**Awaiting live owner comparison of A / Focus, B / Workspace and C / Flow.** No actual trial device, browser or layout acceptance has been reported for this artifact. No decision is resolved and no main-worktree spec has been changed.

## Automated checks

Run in this directory:

```sh
PLAYWRIGHT_MODULE=/home/cyan/dev/github.com/chenxin-yan/os-prototypes/markdown-fidelity/prototypes/markdown-fidelity/node_modules/.pnpm/playwright@1.58.2/node_modules/playwright/index.mjs \
CHROMIUM_PATH=/nix/store/agamzskapmh5018k98bqfwrrb738bgpv-chromium-153.0.8010.52/bin/chromium \
node check.mjs
```

- Node 26.10.0, Playwright 1.58.2, Chromium 153.0.8010.52. These are available probe tools, not a certified production stack.
- Final run: **exit 0**, all 15 cases (A/B/C × 1440/1000/768/390/320 CSS-pixel widths, height 950). No page exceptions or external HTTP requests.
- Covered OS-as-home and the five-Module sidebar, same phone drawer, Task completion independent of Calendar, partial-provider presentation, explicit capture/default destinations, cross-folder synthetic Notes search, source text retained across route/variant changes, simulated conflict/uncertainty/disconnection/storage/fallback states, and horizontal overflow.
- Initial smoke run passed, but manual inspection found C had no Capture access on its desktop editor/other routes. Added assertions first; the next run failed on `C/1440: capture remains available in the editor` (exit 1). Added the header Capture on C's non-home routes; final full run passed. This is a prototype regression check, not a new production test suite.
- `node --check serve.mjs`, `node --check check.mjs`, inline script compilation with `node:vm`, and a trailing-whitespace scan: exit 0. No project typecheck/build/lint pipeline exists for this standalone HTML artifact.
- `curl --fail --silent http://127.0.0.1:4337/` plus byte comparison against `prototype.html`: exit 0. The loopback server serves the current artifact, not the repository tree.
- Screenshots: `/tmp/os-today-notes-{A,B,C}-{width}-{today,notes}.png`. Visually inspected desktop Today across all variants, A/B desktop Notes, C phone Notes, and A/B narrow Today. The floating prototype controls overlay the viewport intentionally; page bottom padding lets underlying content scroll clear.

### Bits UI redesign pass

Rebuilt all three variants as separate token sets styled through Bits UI data attributes. Check updated for the toggle-group capture type (text kept across type switch) and checkbox `data-state`. Runs: copy-wording assertion failed (exit 1, check updated to new copy); then `B/320: horizontal overflow` in the phone editor toolbar (exit 1, fixed by wrapping); then exit 0 for all 15 cases. Screenshot review then found B timeline text clipping, a collapsed now-line, A's editor toolbar misaligned with the document, and blank space under Notes panes; after fixes, final run exit 0 for all 15 cases, no page errors or external requests. Headless fonts were DejaVu Sans only, so serif rendering for C is unverified.

The comparison was written before its initial smoke check (not a test-first production implementation). Only the missing-Capture regression has explicit red/green evidence.

## Boundary

These are synthetic, memory-only presentation checks. The textarea/static preview is not CodeMirror. No provider access, real Notes/Sync integration, actual save/recovery, autosave, durable storage, production security/performance, real-phone/IME trial or owner acceptance is established. The server permits inline script/style for this disposable artifact, not the production CSP.

Assets are currently local and uncommitted on `prototype/today-notes`, in `/home/cyan/dev/github.com/chenxin-yan/os-prototypes/today-notes/prototypes/today-notes/`. Capture a durable commit on this disposable branch when the decision is ready; do not merge the prototype to main.

### Owner selection and Catppuccin pass

Owner (desktop-only trial, exact hardware/browser unrecorded) prefers **A / Focus** (Linear/Things feel); Notes page details are deferred to implementation. Palette: Catppuccin **Latte** light / **Mocha** dark, **Lavender** accent, follow system with Light/Dark/System override. On the contrast trade-off the owner chose option 1: Lavender for fills/selection/Block/checkbox only, not text.

The owner then reported the dark background looked odd. Checked against the official [Catppuccin style guide](https://github.com/catppuccin/catppuccin/blob/main/docs/style-guide.md) (palette 1.8.0 JSON from `catppuccin/palette`). Corrections: Mocha secondary pane Crust → **Mantle**; links and the primary button → **Blue** (guide: links); warnings Peach → **Yellow** (guide: warnings); on-accent text → **Base**; selected file → Overlay 2 at ~25% (guide: selection); borders → Surface 0. Remaining deliberate deviations, per the guide's "legibility first": Latte Subtext 1 for muted copy and Yellow mixed 40% toward Text for warning text (pure Latte Subtext 0 4.37:1, Blue 4.34:1, Yellow 2.31:1 on Base, WCAG AA wants 4.5:1). Latte Blue for links is 4.34:1, a small AA shortfall the guide's role mapping implies. Mauve comparison removed.

Check extended to verify system light/dark following, explicit override winning and URL persistence, and computed Mantle canvas colors; final run exit 0 (15 layout cases + appearance), no page errors/external requests; public tunnel bytes match.

### D / Focus Mono

Owner asked to try everything in monospace. D reuses A's layout and Catppuccin tokens; only the face changes (`"JetBrains Mono","JetBrainsMono Nerd Font",ui-monospace,…`). Owner set body text to 14px; the check asserts it. The page loads no font file, so viewers see their locally installed face. The sandbox had no monospace font; for screenshots JetBrains Mono 2.304 was downloaded to `/tmp/os-mono-fonts` and exposed to Chromium via a temporary `FONTCONFIG_FILE` only (not installed system-wide). Check now includes D in all 20 layout cases and asserts the computed family on body, headings, nav, Tasks and the Notes preview; exit 0, public tunnel bytes match. A production build would self-host the chosen font (no remote loads under ADR-0014).

### E / Focus Hybrid (Jost + JetBrains Mono)

Owner likes JetBrains Mono at 14px and Futura, and requires open-source fonts. Futura is a commercial typeface, so **Jost** (Owen Earl / indestructible type*, inspired by 1920s German geometric sans-serifs; OFL-1.1) stands in for it. Research (`docs/research/monospace-vs-hybrid-ui-typography.md` in the main worktree, uncommitted) favoured proportional reading text over all-mono; E applies the mono-chrome hybrid: JetBrains Mono for nav, labels, meta, times and controls; Jost for page/note titles, Task and event titles, file names and Notes prose (15–17px, since Jost's x-height is smaller).

Both fonts are now bundled in `fonts/` with their OFL texts (Jost[wght].ttf, JetBrainsMono[wght].ttf from `google/fonts` main, `ofl/` directories; METADATA license `OFL`) and served same-origin; the server CSP now allows `font-src 'self'`. D uses the bundled JetBrains Mono too, so viewers no longer need it installed. The check now runs against the served page (`PROTOTYPE_URL`, default `http://127.0.0.1:4337/`) so `@font-face` loads as a viewer's would, and ran **without** the temporary fontconfig: all 25 cases (A–E × 5 widths) passed, `document.fonts` loaded exactly JetBrains Mono and Jost, E's chrome/title/prose computed families asserted, no page errors or cross-origin requests; the tunnel serves byte-identical HTML and both font files.

### F / G: Figtree role split (mono Notes)

Owner wants mono note bodies, mainly for possible future Vim editing. Checked `@replit/codemirror-vim` 6.4.0 source: its block cursor measures the actual character under it (`coordsAtPos`/`coordsForChar`), and only its command panel sets `fontFamily: "monospace"`, so Vim keybindings in CodeMirror 6 do not require a mono document font. Mono remains a preference, not a Vim prerequisite.

Figtree (Erik Kennedy, OFL-1.1, `google/fonts` `ofl/figtree`) bundled with its licence. Both variants: Notes body and Markdown headings in JetBrains Mono, note title a Figtree heading.
- F ("mono writing"): Figtree for sidebar, headings, titles, buttons; JetBrains Mono for meta, dates, times, counts, path, save status, source and capture text.
- G ("mono UI"): like E but Figtree for titles; JetBrains Mono for sidebar, labels, buttons, meta.

Check extended to F/G (35 layout cases) plus per-role computed-family assertions; exit 0, bundled fonts loaded, no page errors or cross-origin requests; tunnel HTML and Figtree bytes match.

### F refinement: mono only for written Markdown; heavier Figtree

Owner chose F and asked that dates like Planned/Deadline also be Figtree, with mono only in limited best-practice cases, and that text be slightly heavier. Checked Linear's shipped CSS (linear.app, all first-party stylesheets fetched): `--font-regular: "Inter Variable", …`; `--font-monospace: "Berkeley Mono", ui-monospace, …`, used for `pre`/`code`, code columns/editable code, branch names and chips. `tabular-nums` (7 rules) aligns numbers in the sans face. Weight tokens: normal 400, medium 510, semibold 590, bold 680.

F now: Figtree for all interface text, including meta/dates/times/counts/path/save status, with `tabular-nums` for digits; JetBrains Mono only for the note body, source editor, Note capture text and code. Weights: body 450, titles/nav/buttons 520, page and note headings 650, note body 420. Because no Today text uses mono any more, browsers fetch JetBrains Mono only on Notes; the check's first run failed on its old both-fonts-on-Today assertion (exit 1), updated to require Figtree on Today and JetBrains Mono on the note. Final run exit 0: 35 layout cases, F per-role family, tabular-nums, weight and Task-vs-Note capture font asserted; tunnel HTML matches.
