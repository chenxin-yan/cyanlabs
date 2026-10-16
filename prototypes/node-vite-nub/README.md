# Node / Vite+ / Nub probe — issue #32

**Status: blocked on Vite alias peer validation and duplicate Vitest paths.** See
[evidence/RESULTS.md](evidence/RESULTS.md) for commands, outcomes and owner decisions.
Crust age exceptions were explicitly approved. Frozen reinstall exits 0 but skips
resolution; fresh strict installation fails. This is not a passing stack baseline.

Disposable evidence only, on `probe/node-vite-nub`, based on OS `1b2304b`.
Nothing here is production scaffolding or a replacement verified baseline.
The historical Bun probe at `047fb07f6e76cc79e4abfa164dc521ea61f44d97`
remains untouched. Reuse its fixtures only after the new prerequisite gate passes.

## Acceptance order and stop rules

1. Nix-provided supported Node LTS and pnpm; exact catalog, official Vite/core
   alias and Vitest alignment; strict peer installation and frozen reinstall.
   Verify physical and runtime Effect/Vitest identity, including infrastructure.
2. Standalone Nub source exports, symlink/tsconfig resolution, maps, watch/restart,
   both signals and bounded preload propagation. Plain Node production output.
3. Port the existing native Effect/Postgres and shared HttpApi/CLI/Kit production
   browser fixtures. Preserve one Module schema collection/root migration history,
   restore, cancellation, SSR/Query isolation, hydration, refresh and drain checks.
4. TS7 plus Svelte's TS6 API companion; negative-to-positive diagnostics and stale
   cleanup; bundled Oxc and browser/architecture negatives.
5. Vite Task ordering, transitive/new/missing inputs, environment invalidation,
   restored web/CLI/skill outputs, uncached persistent shutdown and side effects.
6. Node CLI artifacts outside the dependency tree; publish immutable evidence only
   for passing gates. No full Nix distribution, cloud/private data or deployment.

A selected-candidate failure or unreviewed semantics returns to the owner. No
peer suppression, incompatible overrides, dependency patches, alternate runner,
runtime, framework or orchestrator. No verification pointer update before proof.

## Preflight sources

- `python3 preflight.py` fetches and preserves npm metadata, verifies tarball SHA-1
  against that metadata and extracts unmodified source under ignored `.sources/`.
  This is provenance capture, not a frozen installation or authenticity guarantee.
- [Vite+ local setup](https://viteplus.dev/guide/local-cli): align `vite` with core
  and Vitest with the bundled version; no global manager needed.
- [pnpm 12 settings](https://pnpm.io/settings/dependency-resolution): catalogs in
  overrides are supported; explicitly preserve release age/strict peers. Do not
  copy settings introduced after the selected pnpm minor.
- [Nub 0.9.3 runner](https://github.com/nubjs/nub/blob/v0.9.3/npm/runner/README.md):
  standalone loader; scripts propagate into descendant Node processes.
- [Node support schedule](https://github.com/nodejs/Release/blob/main/schedule.json):
  Node 24 LTS supported through 2028-04-30; Node 26 is not LTS on 2026-09-24.
- [Crust build docs](https://crustjs.com/docs/guide/build-and-distribution):
  published 0.4.1 build/snapshot tooling still invokes Bun, even for Node output.
  Runtime support is distinct from builder support. No Bun build exception or
  local patch is implied by this probe.
