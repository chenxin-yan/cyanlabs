# Node / Vite+ probe — issue #32

**Status (2026-11-08): gates 1, 2, 3 and 6 pass. Gate 4 passes except two `--tsgo`
false negatives, and gate 5 passes except that Kit tasks fingerprint the whole
environment; both are returned to the owner.** `./verify.sh` runs gates 1-6 from a
clean state and passed twice in a row (see [Final gate table](#final-gate-table)).
Strict fresh install, frozen reinstall
and `pnpm peers check` pass with the owner-approved narrow Vite peer exception.
Effect has one physical and runtime copy. While apps/web keeps the TS6 Svelte
companion, the Vite+ core and Vitest have one copy per TypeScript context on disk,
and every process loads exactly one of each (owner-approved criterion). Gate 3
(Postgres, Node API host, Crust CLI, Kit 3 adapter-node output in Chromium) passes.
Gate 2 (`vpx` source runs, maps, watch, signals, bounded loader) and gate 6 (`crust build`
package and skills run from a copy outside the repo) pass. Gate 5 (Vite Task graph) is
in the root `vite.config.ts`. See [evidence/RESULTS.md](evidence/RESULTS.md).

Disposable evidence only, on `probe/node-vite-nub`. Nothing here is production
scaffolding or a verified baseline.
The historical Bun probe at `047fb07f6e76cc79e4abfa164dc521ea61f44d97` remains
untouched. Reuse its fixtures only after gate 1 passes.

## Current stack

- Nix (`nixos-unstable`, revision in `flake.lock`): Node 26 Active LTS
  (`nodejs_26`), `pnpm_12`, and Playwright browsers from `playwright-driver`.
  `@playwright/test` equals the nixpkgs driver version; never run `playwright install`.
- `packageManager` and `engines.pnpm` equal the Nix pnpm exactly; `pmOnFail: error`
  makes a mismatch fail instead of downloading another pnpm. `engines.node` is `^26`.
- Vite+ 1.5.0 (stable) with `vite: npm:@voidzero-dev/vite-plus-core@1.5.0` and
  Vitest at Vite+'s bundled 5.1.0, aligned by the `vite@*` / `vitest@*` overrides.
- Dev runner: Vite+'s bundled `vpx` (local bin, no global CLI), plus
  `node --import vite-plus/register` (1.5) for tools that start Node themselves. Nub
  removed. `dev` scripts: apps/api `vpx --watch src/main.ts`, apps/cli `vpx src/cli.ts`.
- CLI build: `crust build` with the Bun embedded in `@crustjs/crust`; no Bun in the
  Nix shell. The embedded Bun is a generic dynamically linked ELF; it runs here
  through nix-ld and will need `autoPatchelfHook` inside a Nix derivation (#35).
- apps/web declares `vite-plus` itself so Vite+, Kit and the Svelte plugin share
  the TS6-context core in web processes.
- No Alchemy `infra/` workspace (ADR-0018). `packages/db` owns `drizzle-kit`.
- `pg` removed: `@effect/sql-pg` 4.x has its own client and no workspace needs `pg`.
- Postgres 18 (`postgresql_18`) from Nix for tests only. `with-postgres.sh <cmd>` runs
  one command against a throwaway cluster in a temp dir on 127.0.0.1 and a random port,
  then stops and deletes it. `apps/api/src/db.ts` refuses any other database.
- `@types/node` (catalog, already in the graph) for Node code; `vp run typecheck`
  runs TS 7 `tsc --noEmit` over apps/api, apps/cli and packages.

## Layout

- `packages/counter` (`./http` HttpApi group, private `src/schema.ts`), `packages/auxiliary`
  (`./schema`, incl. the `probe_records` codec fixture), `packages/api-client`
  (`.` client, `./contract`), all source-exported.
- `packages/db`: one Drizzle config selecting both Module schemas, one history in
  `packages/db/migrations/`. Its `generate` and `up` scripts run from the probe root.
- `apps/api`: Node host (`src/main.ts`, prints `API_READY`/`API_STOPPED`), release
  migration step (`src/migrate.ts`), portable tests (`pnpm run test`), runtime tests
  (`pnpm run test:runtime`, inside `with-postgres.sh`) and runner tests
  (`pnpm run test:runner`), discovered as separate Vitest projects.
- `apps/cli`: Crust CLI (`src/cli.ts`, with `skill()`; SIGTERM cancels through
  `execute({ signal })`) over `@probe/api-client`. `pnpm run build` (`crust build`) stages
  `.crust/root` (bundle + skills). `test:runtime` and `test:runner` spawn the API host and
  the CLI as real processes; `test:artifact` runs the built package from a temp copy.
- `tooling/record-loaded.mjs`: `--import` hook the runner tests and the task-cache check use
  to log the Effect and Vite+ core copies and workspace files each process loads.
- `tooling/task-cache.mjs <log-dir>`: the gate 5 checks, all through `vp run`.
  `tooling/side-effect.mjs` is its uncached side-effect fixture.
- `apps/web`: Kit 3 + adapter-node (`vite.config.ts`, no `svelte.config.js`), `#lib/*`
  subpath imports, `/api/*` forwarded to the loopback API host by `src/hooks.server.ts`.
  `pnpm run build` (`vp build`), `pnpm run start` (`node build`), `pnpm run check`
  (svelte-check `--tsgo --incremental`), `pnpm run test:web` (Playwright, `browser.spec.ts`
  only; Vitest includes `src/**/*.test.ts`), `check-diagnostics.sh <log-dir>`.
- Root `vite.config.ts`: Oxfmt (`fmt`, Svelte enabled) and Oxlint (`lint`) blocks for
  `vp fmt`, `vp lint` and `vp check`, the `tooling/` Vitest tests (`vp run test`):
  `architecture.mjs` (workspace import rules, Oxc parser/resolver from the Vite+ core)
  and the format/lint negatives, and the Vite Task graph (`run.tasks`, below).
- `verify.sh <log-dir>`: every gate end to end from a clean state, inside
  `nix develop 'path:.'`; exits non-zero at the first failing step.

## Vite Task graph

All tasks belong to the root package and set `cwd`; run them with `vp run <task>` from the
probe root. Packages are source-only (no build tasks); consumers track package sources.

- Cached, nothing restored: `typecheck`, `static` (`vp check`), `test` (tooling),
  `api:test` (portable), `web:check`.
- Cached with outputs: `web:sync` (Kit generated files) → `web:check` → `web:build`
  (`apps/web/build`, `.svelte-kit/output`; env `PROBE_RELEASE` = Kit version name);
  `cli:build` (`apps/cli/.crust`: bundle, skills, manifest).
- Aggregates: `build` (web and CLI), `ci` (all cached tasks).
- Uncached: `api:dev` (persistent), `api:migrate`, `db:generate`, `api:test:runtime`,
  `api:test:runner`, `cli:test:runtime`, `cli:test:runner`, `cli:test:artifact`
  (after `cli:build`), `web:test` (Playwright, after `web:build`), `side-effect`.
  Installs are not tasks: `verify.sh` installs before Vite+ exists.
- Every cached task also fingerprints `flake.lock` and `pnpm-lock.yaml`. App-local bins run
  through `vpx` because `vp run` only puts the root `node_modules/.bin` on PATH.

## Approved peer exception

`peerDependencyRules.allowedVersions` lists one entry per consumer whose `vite`
peer failed fresh strict install only because pnpm compares the alias version
(1.4.0) with Vite ranges: Kit, the Svelte Vite plugin, vitefu, Vitest and its
mocker, each pinned to its exact version and to core 1.4.0. This is an
owner-approved temporary exception for
[vite-plus#2806](https://github.com/voidzero-dev/vite-plus/issues/2806); remove it
when vite-plus-core versions match Vite's major. Any other consumer still fails
(negative test in the evidence). The blanket `allowAny` rules and toolchain
`minimumReleaseAgeExclude` list written by `vp migrate` are not used.

## Acceptance order and stop rules

1. Nix-provided Node LTS and pnpm; exact catalog, core alias and Vitest alignment;
   strict fresh install, frozen reinstall and peer check. Physical and runtime
   Effect/Vitest identity.
   _Passes 2026-11-08 (`evidence/2026-11-08/`, top-level logs)._
2. `vpx` source runs: workspace source exports, symlink/tsconfig resolution, maps,
   watch/restart, signals and bounded propagation. Plain Node production output.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate2/`); tsconfig `paths` not used._
3. Port the native Effect/Postgres and shared HttpApi/CLI/Kit browser fixtures.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate3-server/`, `gate3-web/`)._
   Preserve one Module schema collection/root migration history, restore,
   cancellation, SSR/Query isolation, hydration, refresh and drain checks.
4. TS7 plus Svelte's TS6 API companion; negative-to-positive diagnostics and stale
   cleanup; bundled Oxc and browser/architecture negatives.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate4/`) except two `--tsgo` false negatives
   (missing `.svelte` import, `#lib` component props, language-tools#3142), returned to owner._
5. Vite Task ordering, inputs, environment invalidation, restored web/CLI/skill
   outputs, uncached persistent shutdown and side effects.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate5/`) except Kit tasks fingerprinting the
   whole environment, including undeclared secrets (hashed), returned to owner._
6. Node CLI artifacts outside the dependency tree; publish evidence only for
   passing gates. No full Nix distribution, cloud/private data or deployment.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate6/`): embedded Bun via nix-ld, no `bun` on PATH._

A failure or unreviewed semantics returns to the owner. No peer suppression beyond
the approved exception, incompatible overrides, dependency patches, alternate
runtime, framework or orchestrator. No verification pointer update before proof.

## Final gate table

From `nix develop 'path:.' -c ./verify.sh <log-dir>`, run twice from a clean state on
2026-11-08: `evidence/2026-11-08/final/run1.log` and `run2.log`, each `exit 0`, 16 steps.

| Gate                                      | Result                                                    | verify.sh steps                                                                   |
| ----------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1 toolchain, install, peers, identity     | pass                                                      | toolchain, clean, install-frozen, peers-check, identity                           |
| 2 `vpx` runner                            | pass                                                      | api-runner, cli-runner                                                            |
| 3 Postgres, API, CLI, Kit in Chromium     | pass                                                      | tasks-ci (portable), api-runtime, cli-runtime, web-browser, db-generate-no-change |
| 4 TS7/TS6, diagnostics, Oxc, architecture | pass; two `--tsgo` false negatives returned to owner      | tasks-ci (typecheck, static, test, web:check), web-diagnostics                    |
| 5 Vite Task graph and cache               | pass; Kit whole-environment fingerprint returned to owner | task-cache                                                                        |
| 6 CLI artifact outside the repo           | pass                                                      | tasks-ci (cli:build), cli-artifact                                                |

Authoritative catalog: `pnpm-workspace.yaml` (last changed in `929567d`, sha256
`c970f8e7…124f`). Lockfile: `pnpm-lock.yaml` from commit
`cf0efa9b52db553cf1e691e41ddba2e8f3a454ea` (sha256 `6ba16e17…8306`), unchanged by this
stage; both verify runs check the frozen install leaves it byte-identical.

## Sources

- `python3 preflight.py` saves npm metadata for the pinned versions under
  `evidence/2026-11-02/`, checks tarball SHA-1 against it and extracts unmodified
  source into ignored `.sources/`. Provenance capture, not an authenticity guarantee.
- [Vite+ local setup](https://viteplus.dev/guide/local-cli) and
  [migrate rules](https://github.com/voidzero-dev/vite-plus/blob/v1.4.0/docs/guide/migrate-rules.md):
  core alias, bundled Vitest, `@*` override keys.
- [Vite+ `vpx`](https://viteplus.dev/guide/vpx#running-scripts): TS/JS file runner.
- [Vite Task run config](https://viteplus.dev/config/run), [caching](https://viteplus.dev/guide/cache)
  and [automatic tracking](https://viteplus.dev/guide/automatic-data-tracking); the same
  pages ship in `node_modules/vite-plus/docs/`.
- [pnpm peer settings](https://pnpm.io/settings/peer-dependencies) and
  [`pmOnFail`](https://pnpm.io/settings/cli#pmonfail).
- [Node release schedule](https://github.com/nodejs/Release/blob/main/schedule.json):
  Node 26 Active LTS since 2026-10-28.
- [Crust build docs](https://crustjs.com/docs/guide/build-and-distribution) and
  [crust module](https://crustjs.com/docs/modules/crust#install): the npm `crust`
  command launches a standalone executable with Bun embedded; `artifact` is
  required since 0.5.0.
