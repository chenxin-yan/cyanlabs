# Throwaway Obsidian link probe

Question: which observed Obsidian link-resolution and rewrite rules should Notes adopt? These are synthetic runtime observations, **not a production resolver or proof of safe Sync repair**. [FINDINGS.md](FINDINGS.md) distinguishes those observations from the owner-accepted Notes differences.

## Environment

- Observed 2026-09-24, Obsidian/API 1.13.7, NixOS Linux x86_64, ext4 (case-sensitive), Xvfb 21.1.24, Electron 43.6.0 / Chromium 150.0.7871.250.
- Nixpkgs input: `/nix/store/nhsyx7qja6j11bkvc8cm1psw6z4bk9mn-source`, NAR `sha256-kK3t7gwoz4Nx8RF46cs1Xz/skKNcK7y3KYP+gGqX6W8=`. Exact local launch paths are in `launch.sh`; they are not a portable installer.
- Official release archive: <https://github.com/obsidianmd/obsidian-releases/releases/download/v1.13.7/obsidian-1.13.7.tar.gz>, Nix hash `sha256-08vjdcv6QCTbGRC5gZFkn0E0xcSK7l5gtudxOYfc2yg=`.
- Unmodified application `obsidian.asar` SHA-256: `a52a7daf1e2460bae03de80f2816604bd16a56cd374fbe5ce8d1a9ef5604059d`. Nix packaging patches the Electron launcher's app-scheme CORS registration for PDF support, not the resolver. PDF rendering is not tested here.
- Separate temporary HOME, XDG directories and profile under `/tmp/os-obsidian-link-probe`; no real notes/settings. Updater disabled. Remote debugging listens on **127.0.0.1:19233** only; stop the desktop when finished.
- Default probe settings: shortest generated links, wikilinks, automatic link updates on, root new-note location, unsupported-file discovery on. No core plugins; the sole community plugin exposes Obsidian's public API without replacing any behavior. Temporary settings variations are recorded in the results.

## Files and execution

Run from this worktree. `eval.mjs` uses Node's built-in fetch/WebSocket to evaluate finite scripts in the isolated renderer. It records thrown errors and times out after 60 seconds. Scripts that manipulate notes verify the exact disposable vault path first. Never point this harness at a real vault.

Initial preparation on a fresh temporary tree:

1. Create `home`, `config`, `data`, `cache`, `runtime`, `profile`, `vault/.obsidian` under `/tmp/os-obsidian-link-probe`. Set runtime directory permissions to 0700.
2. Write `# PROTOTYPE — disposable synthetic vault` to `vault/Probe.md`.
3. Run `python3 prototypes/obsidian-links/seed.py`. It refuses an already seeded vault. `fixtures.json` records the original synthetic files.
4. Put `{"vaults":{"0123456789abcdef":{"path":"/tmp/os-obsidian-link-probe/vault","open":true}},"updateDisabled":true}` in `profile/obsidian.json`.
5. Copy `probe-plugin.cjs` and `probe-manifest.json` into `vault/.obsidian/plugins/probe-api/` as `main.js` and `manifest.json`.
6. Start `bash prototypes/obsidian-links/launch.sh` under a process manager. The exact Nix packages were obtained with `NIXPKGS_ALLOW_UNFREE=1 nix build --impure --no-link --print-out-paths nixpkgs#obsidian nixpkgs#xvfb-run`; using a different nixpkgs input does **not** reproduce these pins.
7. Once the vault has loaded, run:

```sh
node prototypes/obsidian-links/eval.mjs '(async()=>{await app.plugins.loadManifests();await app.plugins.setEnable(true);await app.plugins.enablePlugin("probe-api");return probeAPI.apiVersion;})()'
node prototypes/obsidian-links/eval.mjs --file prototypes/obsidian-links/observe.js > prototypes/obsidian-links/results/baseline.json
node prototypes/obsidian-links/eval.mjs --file prototypes/obsidian-links/experiment.js > prototypes/obsidian-links/results/experiment.json
node prototypes/obsidian-links/eval.mjs --file prototypes/obsidian-links/followup.js > prototypes/obsidian-links/results/followup.json
```

The three plugin-loading methods and vault setting setter are runtime-inspected harness setup internals, not proposed OS dependencies. Experiment operations use the public API declarations at [commit cc17443](https://github.com/obsidianmd/obsidian-api/blob/cc1744324150c632416857c98964f87b1574a5fc/obsidian.d.ts), and the installed runtime confirms those exports. Metadata indexing/watcher observations allow 1.2 seconds per stage; this is a bounded observation window, **not** an eventual-repair or latency guarantee.

`followup.js` leaves a rename-confirmation dialog open. Select **Do not update**, await `window.pendingRename` and restore `app.vault.setConfig('alwaysUpdateLinks',true)`; `results/toggle-declined.json` records the resulting unchanged source. Stop the desktop, rename `Closed/Target.md` to `Closed/Renamed.md` and folder `External` to `ExternalMoved`, then restart and evaluate `restart.js`; `closed-mutations.json` records those exact filesystem operations. Finally evaluate `headings.js` for normalization and chained-heading cases. Do not blindly rerun mutation scripts against an already mutated vault.

The first rendered-click run failed because below-viewport links were not rendered; the corrected script scrolls before querying. The initial restart script had a syntax typo; the saved version was syntax-checked and successfully rerun. All saved result JSON files come from completed runs. See FINDINGS for the other setup corrections.

## Interpretation traps

- `baseline.json` already contains other notes named Target in the move fixtures. **Unique**, not Target, is the unique-before/duplicate-after experiment.
- Raw `getFirstLinkpathDest` / `resolveSubpath` calls do not preprocess authored text. The Markdown parser NFC-normalizes link targets and URL-decodes Markdown destinations. Compare `parsed-baseline` and rendered clicks before drawing Unicode/encoding conclusions.
- Passing raw NFD `Café` directly to `openLinkText` created a new root note in the API-navigation experiment. The follow-up deletes only that synthetic artifact and checks the actual rendered NFD wikilink. Do not mistake the raw API behavior for normal clicking.
- A file successfully opening does not prove its fragment resolved. Fragment outcomes are separately captured from `resolveSubpath`; navigation snapshots record the file, not a verified visual scroll position.
- The root Target introduced during the path matrix intentionally changes what bare `Target.md` means. Its later non-rewrite when another Target moves is not a repair failure.
- Observed rename text can reformat frontmatter, shorten paths and produce ordinary-Markdown-nonportable basenames. That does not override Notes' preservation/safety requirements.

## Verification limits

No macOS/APFS, phone, real Atlas, concurrent writes, crash-safe multi-file repair, rich-text round-trip, arbitrary plugins, PDF playback/rendering, performance or production implementation is certified. Proprietary resolver tie-breaking must not be inferred beyond the recorded cases. Exact observed results and owner-selected deviations must remain distinguishable.
