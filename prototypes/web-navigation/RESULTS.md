# Navigation prototype observations

## Owner verdict

The owner said a sidebar works best but disliked the proposed designs and wants those handled separately. They explicitly rejected a Today sidebar entry: clicking **OS** should return home to Today's content. They then chose **Collapsible sidebar** for phone navigation, with OS still the home link, and reported **Desktop only** as their actual trial device category. Exact hardware/browser were not recorded.

Accepted: Module-only desktop sidebar, OS-as-home, and the same sidebar behind a phone menu. Not accepted: visual styling, Today composition, Notes pane layout or exact capture/search/status placement. Those remain in [Prototype: Today and Notes layouts within the sidebar shell](https://github.com/chenxin-yan/os/issues/37). Variant A was updated to demonstrate the navigation correction; no new human trial of that revision or real-phone acceptance is inferred. B/C remain rejected comparison alternatives.

## Bounded automation

Tools: Node 26.10.0, existing Playwright 1.58.2, Chromium 153.0.8010.52. These are disposable probe tools, not the selected production runtime bundle.

Command (exit 0):

```sh
PLAYWRIGHT_MODULE=/home/cyan/dev/github.com/chenxin-yan/os-prototypes/markdown-fidelity/prototypes/markdown-fidelity/node_modules/playwright/index.mjs \
CHROMIUM_PATH=/nix/store/agamzskapmh5018k98bqfwrrb738bgpv-chromium-153.0.8010.52/bin/chromium \
node check.mjs
```

All nine variant/viewport cases passed: A/B/C at 1440, 390 and 320 CSS pixels, 950px height. The script checks Today, independent Task completion, capture destinations, Module-scoped Notes filtering, folder/editor navigation, in-memory text across route/variant/state switches, source-field arrow handling, status scenarios, unknown pending Sync work, phone Module access, page errors, external HTTP requests and horizontal overflow. No page errors or external HTTP requests were observed. Initial checks were written after the prototype. For the owner correction, added a navigation assertion before changing the artifact: it failed with `Today is not a sidebar destination` (exit 1, observed count 1 instead of 0). After changing variant A, all nine cases passed again (exit 0), including OS-home navigation from Notes, no Today sidebar entry, and exactly the five Modules in the phone drawer. This is bounded navigation evidence, not production certification.

Screenshot inspection of desktop Today/Notes and narrow layouts caught redundant header controls and cramped phone header text. Removed duplicate desktop actions, hid redundant phone titles, and reran all nine cases successfully. Screenshots are disposable `/tmp/os-navigation-<variant>-<width>-<page>.png` outputs, not durable evidence assets; rerun to regenerate.

Additional commands: `node --check serve.mjs` (exit 0); `curl -fsS 'http://127.0.0.1:4336/?variant=B' -o /tmp/os-navigation-served.html` (exit 0). The loopback server serves the artifact; it exposes no repository files. No main-worktree production typecheck/lint/build exists to run; the current repository is an architecture specification. No dependency install or production code change was made.

## Not verified

- Actual phone use, input/IME, touch or accessibility assistive technology. Desktop structure preference is recorded above; no visual-design acceptance is implied.
- Real CodeMirror, autosave, local draft retention, revision checks, recovery, Notes indexing, link resolution, Sync or provider integration.
- Production Svelte/Node integration, private ingress, production CSP, capacity, performance targets or offline behavior.

The variant bar is review tooling, not proposed OS navigation. Its phone screen-space cost is not part of a production layout. Synthetic state controls only demonstrate placement and wording; text is never persisted or submitted.
