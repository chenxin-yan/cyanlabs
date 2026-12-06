# Node / Vite+ probe — issue #32

**Status (2026-12-06, version refresh for issue #41): gates 1–6 pass with every pin at its
current compatible release. The Vite peer exception and the CLI's own SIGTERM wiring are
removed. One owner-accepted known limit stays: one `--tsgo` false negative (Q31; tripwired so an
upstream fix fails the run). The second false negative and the Kit whole-environment
fingerprint (Q32) are fixed upstream.**
`./verify.sh` runs gates 1–6 from a committed git tree with clean build state; it passed twice in
a row in a fresh clone (see [Final gate table](#final-gate-table)). It needs registry network
access. Strict fresh install, frozen reinstall and `pnpm peers check` pass with no peer rule.
Effect has one physical and runtime copy. While apps/web keeps the TS6 Svelte companion, the
Vite+ core and Vitest have one copy per TypeScript context on disk, and every process loads
exactly one of each (owner-approved criterion). The web app follows ADR-0014's query policy
(5 s freshness and poll, AbortSignal cancellation, one transient read retry). The API ships as
a `vp pack` release build, deployed with `pnpm deploy --prod` and run from outside the
repository. Packages own their tasks, except apps/web's, which stay root tasks while the TS6
companion exists (one core per process). See [evidence/RESULTS.md](evidence/RESULTS.md); its
top section has the before-and-after version table.

Disposable evidence only, on `probe/node-vite-nub`. Nothing here is production
scaffolding or a verified baseline.
The historical Bun probe at `047fb07f6e76cc79e4abfa164dc521ea61f44d97` remains
untouched. Reuse its fixtures only after gate 1 passes.

## Current stack

- Nix (`nixos-unstable`, revision in `flake.lock`): Node 26 Active LTS
  (`nodejs_26`), `pnpm_12`, and Playwright browsers from `playwright-driver`.
  `@playwright/test` equals the nixpkgs driver version; never run `playwright install`.
- `packageManager` pins pnpm with its integrity, `pnpm@12.9.0+sha512.<hex>` (corepack's form:
  the registry `dist.integrity` of pnpm 12.9.0 as hex, equal to the tarball's sha512);
  `engines.pnpm` is `12.9.0`. `engines.node` is `^26`. pnpm and `@playwright/test` follow the
  Nix pin: nixpkgs still ships pnpm 12.9.0 and Playwright 1.64.1 (npm has 12.26.0 and 1.65.2).
- Which pnpm runs (owner decision Q37): Nix supplies Node and the pnpm for direct commands
  (`pnpm install`, `pnpm deploy`, `verify.sh`); `pmOnFail: error` makes the Nix pnpm fail on any
  other pinned version instead of switching. `vp run` tasks use Vite+'s own pnpm of the same
  pinned version: `vp run` provisions it into Vite+'s data dir (`~/.local/share/vite-plus`, or
  `VP_HOME`), checks it against the pinned hash, and puts it first on task PATH. That needs the
  network once per data dir. For #35: offline Nix derivation builds must call `vp build` /
  `vp pack` directly, not through `vp run`.
- Vite+ 1.9.0 (stable) with `vite: npm:@voidzero-dev/vite-plus-core@8.4.0` and
  Vitest at Vite+'s bundled 5.1.2, aligned by the `vite@*` / `vitest@*` overrides. The core is
  now versioned after Vite's major, so strict peers pass with no exception. Vite+ itself
  depends on `tsrs@7.1.0-beta.tsrs7`, a prerelease in the toolchain only.
- Dev runner: Vite+'s bundled `vpx` (local bin, no global CLI), plus
  `node --import vite-plus/register` for tools that start Node themselves. Nub
  removed. `dev` scripts: apps/api `vpx --watch src/main.ts`, apps/cli `vpx src/cli.ts`.
- API build: `vp pack` (Vite+'s bundled tsdown) to `apps/api/dist` (`main.mjs`,
  `migrate.mjs`, the migration history). Workspace packages are devDependencies and are
  inlined; npm dependencies stay external (`deps.onlyImport` rejects anything else). Release
  copy: pnpm 12's `pnpm --filter @probe/api --prod deploy <dir>` (since 12.2 no
  `injectWorkspacePackages` needed); `files: ["dist"]`.
- CLI build: `crust build` with the Bun embedded in `@crustjs/crust`; no Bun in the
  Nix shell. Since Crust 0.7 it type-checks the project first with the project's own
  `tsc --noEmit` and needs a `tsconfig.json` beside the CLI (`apps/cli/tsconfig.json` extends
  the root one). The embedded Bun is a generic dynamically linked ELF; it runs here
  through nix-ld and will need `autoPatchelfHook` inside a Nix derivation (#35).
- apps/web declares `vite-plus` itself so Vite+, Kit and the Svelte plugin share
  the TS6-context core in web processes.
- No Alchemy `infra/` workspace (ADR-0018). `packages/db` owns `drizzle-kit`.
- `pg` removed: `@effect/sql-pg` 4.x has its own client and no workspace needs `pg`.
- Postgres 18 (`postgresql_18`) from Nix for tests only. `with-postgres.sh <cmd>` runs
  one command against a throwaway cluster in a temp dir on 127.0.0.1 and a random port,
  then stops and deletes it. `apps/api/src/db.ts` refuses any other database.
- `@types/node` (catalog, already in the graph) for Node code; `vp run typecheck`
  runs TS 7 `tsc --noEmit` over apps/api, apps/cli, packages and `tooling/` (`allowJs`, so
  the `.mjs` tooling modules give the tests their types).
- Effect `runMain` exits 130 when SIGTERM interrupts the API host. A systemd unit needs
  `SuccessExitStatus=130` (or a custom teardown); recorded for #35.
- A Crust 0.7 CLI interrupted by SIGINT or SIGTERM runs its finalizers and then dies by that
  signal (no exit code; a shell sees 130 or 143). It handles both signals itself.

## Layout

- `packages/counter` (`./http` HttpApi group, private `src/schema.ts`), `packages/auxiliary`
  (`./schema`, incl. the `probe_records` codec fixture), `packages/api-client`
  (`.` client, `./contract`), all source-exported, no build and no tasks.
- `packages/db`: one Drizzle config selecting both Module schemas, one history in
  `packages/db/migrations/`. Its `generate` and `up` scripts run from the probe root
  (`vp run @probe/db#generate`).
- `apps/api`: Node host (`src/main.ts`, prints `API_READY`/`API_STOPPED`; diagnostic
  `/__probe/stats` and `/__probe/slow` routes outside the contract), release migration step
  (`src/migrate.ts`). Tasks in `vite.config.ts`: `test` (portable, cached), `build`
  (`vp pack`, cached, `dist/**`), `test:artifact` (after `build`, inside `with-postgres.sh`).
  Scripts: `dev`, `start` (`node dist/main.mjs`), `migrate`, `test:runtime` (inside
  `with-postgres.sh`), `test:runner`. Vitest projects `portable`, `runtime`, `runner`,
  `artifact`.
- `apps/cli`: Crust CLI (`src/cli.ts`, with `skills()`; commands declare the Contexts they
  read with `.use()`) over `@probe/api-client`. Tasks: `build` (`crust build`, cached,
  `.crust/**`: bundle + skills in `.crust/root`), `test:artifact` (after `build`, the package
  from a temp copy, plus an in-place rebuild that must be inert and byte-identical). Scripts:
  `dev`, `test:runtime`, `test:runner`.
- `apps/web`: Kit 3 + adapter-node (`vite.config.ts`, no `svelte.config.js`), `#lib/*`
  subpath imports, `/api/*` forwarded to the loopback API host by `src/hooks.server.ts`,
  ADR-0014 query policy in `src/lib/counter.ts`. Its tasks are root tasks (below): `web:sync`
  → `web:check` (svelte-check `--tsgo --incremental`) → `web:build` (`vpx vp build`, env
  `PROBE_RELEASE` = Kit version name), `web:test` (Playwright, `browser.spec.ts` only; after
  `web:build` and `@probe/api#build`). Script: `start` (`node build`).
  `check-diagnostics.sh <log-dir> [--tsgo-experimental-api]` (the flag: report-only Q36 trial).
- `tooling/record-loaded.mjs`: `--import` hook the runner tests and the task-cache check use
  to log the Effect and Vite+ core copies and workspace files each process loads.
- `tooling/task-cache.mjs <log-dir>`: the gate 5 checks, all through `vp run`.
  `tooling/side-effect.mjs` is its uncached side-effect fixture.
- Root `vite.config.ts`: Oxfmt (`fmt`, Svelte enabled) and Oxlint (`lint`) blocks for
  `vp fmt`, `vp lint` and `vp check`, the `tooling/` Vitest tests (`vp run test`):
  `architecture.mjs` (workspace import rules, Oxc parser/resolver from the Vite+ core; run on
  its fixture tree only) and the format/lint negatives, and the root tasks (below).
- `verify.sh <log-dir>`: every gate end to end inside `nix develop 'path:.'`; exits non-zero at
  the first failing step. It refuses a dirty git tree (`git status` outside evidence/ must be
  empty; `VERIFY_ALLOW_DIRTY=1` allows one for development runs), then deletes dependencies,
  build output and the task cache. Host state is not reset. It needs registry network access:
  `pnpm deploy` (step api-artifact) verifies registry metadata for its supply-chain policy, and
  `vp run` provisions the pinned pnpm when Vite+'s data dir lacks it.

## Vite Task graph

Packages own their commands: cached or ordered tasks live in the package's own
`vite.config.ts` (`run.tasks`); plain uncached commands stay package scripts, which Vite Task
never caches by default (`run.cache` is not set). Each command is defined once. Run a package
task from its directory (`vp run build`) or from anywhere (`vp run @probe/api#build`).

**One temporary exception: the apps/web tasks are root tasks** (`cwd: 'apps/web'`), defined
only there. `vp run` evaluates every package config to find tasks, and apps/web's `vite-plus`
import loads its TS6-context core into the runner next to the root TS7-context one, which
breaks the one-core-per-process criterion (`evidence/2026-11-08/fix/item3/web-tasks-in-package/`,
record 31). They move into `apps/web/vite.config.ts` when the TS6 companion is removed.

- Root (`vite.config.ts`): `typecheck`, `static` (`vp check`), `test` (tooling): cached,
  nothing restored. Aggregates `build` (`web:build`, `@probe/cli#build`, `@probe/api#build`)
  and `ci` (root checks, `@probe/api#test`, `build`). `side-effect` (uncached).
- apps/web (root tasks): `web:sync` (Kit generated files, restored) → `web:check` →
  `web:build` (`apps/web/build/**`, `.svelte-kit/output/**`); `web:test` (uncached) depends on
  `web:build` and, across packages, on `@probe/api#build`: Playwright runs the production web
  build and the API release build.
- `@probe/cli`: `build` (`.crust/**`), `test:artifact` (uncached, after `build`).
- `@probe/api`: `test` (portable), `build` (`dist/**`), `test:artifact` (uncached, after `build`).
- Uncached scripts: `@probe/api` `dev`, `migrate`, `test:runtime`, `test:runner`;
  `@probe/cli` `dev`, `test:runtime`, `test:runner`; `@probe/db` `generate`.
  Installs are not tasks: `verify.sh` installs before Vite+ exists.
- Every cached task also fingerprints `flake.lock` and `pnpm-lock.yaml`
  (`{ base: 'workspace' }` in package configs). Root tasks see the root
  `node_modules/.bin` first on PATH, so apps/web bins run through `vpx` (`vpx vp build` uses
  apps/web's own bin and TS6-context core).

## Peer exception: removed

The narrow `peerDependencyRules.allowedVersions` exception for
[vite-plus#2806](https://github.com/voidzero-dev/vite-plus/issues/2806) is gone. The Vite+ core
alias is now versioned 8.4.0, inside every consumer's Vite range, so a strict fresh install,
the frozen reinstall and `pnpm peers check` pass with no rule
(`evidence/2026-12-06/install-fresh-no-exception.log`, `peers-check.log`). No
`peerDependencyRules`, `allowAny` or `minimumReleaseAgeExclude` entry exists.

## Acceptance order and stop rules

1. Nix-provided Node LTS and pnpm; exact catalog, core alias and Vitest alignment;
   strict fresh install, frozen reinstall and peer check. Physical and runtime
   Effect/Vitest identity.
   _Passes 2026-11-08 (`evidence/2026-11-08/`, top-level logs; negatives re-run in `fix/item5/`)._
2. `vpx` source runs: workspace source exports, symlink/tsconfig resolution, maps,
   watch/restart, signals and bounded propagation. Plain Node production output.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate2/`; tsconfig `paths`, `.js`→`.ts` and
   extensionless imports in `fix/item5/`). Production output: the API `vp pack` build and
   the CLI `crust build` package run on plain Node from copies outside the repository
   (`fix/item2/`, `gate6/`); the web build runs as `node build`._
3. Port the native Effect/Postgres and shared HttpApi/CLI/Kit browser fixtures.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate3-server/`, `gate3-web/`, ADR-0014 query
   policy in `fix/item1/`)._
   Preserve one Module schema collection/root migration history, restore,
   cancellation, SSR/Query isolation, hydration, refresh and drain checks.
4. TS7 plus Svelte's TS6 API companion; negative-to-positive diagnostics and stale
   cleanup; bundled Oxc and browser/architecture negatives.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate4/`). One `--tsgo` false negative
   (a missing `.svelte` import, language-tools#3187) is an accepted upstream limit (Q31),
   tripwired in `check-diagnostics.sh` (`fix/q31/`). The second one (`#lib` component props,
   language-tools#3142) is fixed upstream: its tripwire fired on 2026-12-06 and the case is now
   an ordinary must-fail check. The
   architecture gate runs on its fixture tree only. Non-gating trial (Q36): the same cases
   under svelte-check's `--tsgo-experimental-api` (an experimental API that "might break without
   warning"; it cannot run with `--incremental`) catch all of them, the remaining gap included
   (`fix2/q36/`, verify step web-diagnostics-trial). Selecting it is the owner's later decision._
5. Vite Task ordering, inputs, environment invalidation, restored web/CLI/skill
   outputs, uncached persistent shutdown and side effects.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate5/`, re-proved after the move to package
   tasks in `fix/item3/`; apps/web tasks stay root tasks while the TS6 companion exists). Kit tasks no longer
   fingerprint the whole environment (vite-task#505): tasks receive only declared env vars, so
   rotating an undeclared secret invalidates nothing._
6. Node CLI artifacts outside the dependency tree; publish evidence only for
   passing gates. No full Nix distribution, cloud/private data or deployment.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate6/`): embedded Bun via nix-ld, no `bun` on PATH;
   skill content and inert generation in `fix/item5/`._

A failure or unreviewed semantics returns to the owner. No peer suppression,
incompatible overrides, dependency patches, alternate
runtime, framework or orchestrator. No verification pointer update before proof.

## Final gate table

From `nix develop 'path:.' -c ./verify.sh <log-dir>`, run twice in a fresh clone of the refresh
commit on 2026-12-06 (empty git status, so `repo-clean` passed without `VERIFY_ALLOW_DIRTY`;
clean build state; host state not reset): `evidence/2026-12-06/final/run1.log` and `run2.log`,
each `exit 0`, 20 steps. The commit and details are in
[RESULTS](evidence/RESULTS.md#version-refresh--2026-12-06). The 2026-11-08 runs of the earlier
pins are in `evidence/2026-11-08/fix2/final/`.

| Gate | Result | verify.sh steps |
| 1 toolchain, install, peers, identity | pass, with no peer exception | toolchain, repo-clean, clean, install-frozen, peers-check, identity |
| 2 `vpx` runner, plain Node production | pass | api-runner, cli-runner, api-artifact |
| 3 Postgres, API, CLI, Kit in Chromium | pass (incl. ADR-0014 query policy: freshness, poll, abort, one retry for 502/503/504 and transport failures, none for 400 or SSR; the hidden/offline poll pause is Query's default and not tested) | tasks-ci (portable), api-runtime, cli-runtime, web-browser, db-generate-no-change |
| 4 TS7/TS6, diagnostics, Oxc, architecture | pass; one accepted `--tsgo` gap (tripwired); architecture on fixtures only; `--tsgo-experimental-api` trial reported, not gating (Q36) | tasks-ci (typecheck, static, test, web:check), web-diagnostics, web-diagnostics-trial |
| 5 Vite Task graph and cache | pass; an undeclared secret reaches no task, and a declared untracked one invalidates none | task-cache |
| 6 CLI artifact outside the repo | pass | tasks-ci (@probe/cli#build), cli-artifact |
| – | sources and repository status unchanged by the checks | sources-restored, repo-status-unchanged |

`vp run` provisions the pinned pnpm (same version, hash-checked) into Vite+'s data directory and
puts it first on every task PATH; this is Vite+'s intended model (owner decision Q37,
`evidence/2026-11-08/fix2/pm-integrity.log`).

Authoritative catalog: `pnpm-workspace.yaml`. Lockfile: `pnpm-lock.yaml`, regenerated from
nothing for the refresh; both verify runs check the frozen install leaves it byte-identical.

## Sources

- `python3 preflight.py` saves npm metadata for the pinned versions under
  `evidence/2026-11-02/`, checks tarball SHA-1 against it and extracts unmodified
  source into ignored `.sources/`. Provenance capture, not an authenticity guarantee.
- [Vite+ local setup](https://viteplus.dev/guide/local-cli) and
  [migrate rules](https://github.com/voidzero-dev/vite-plus/blob/v1.5.0/docs/guide/migrate-rules.md):
  core alias, bundled Vitest, `@*` override keys.
- [Vite+ `vpx`](https://viteplus.dev/guide/vpx#running-scripts): TS/JS file runner.
- [Vite Task run config](https://viteplus.dev/config/run), [caching](https://viteplus.dev/guide/cache)
  and [automatic tracking](https://viteplus.dev/guide/automatic-data-tracking); the same
  pages ship in `node_modules/vite-plus/docs/`.
- [Vite+ `vp pack`](https://viteplus.dev/guide/pack) (bundled tsdown 0.23, `deps` options) and
  [package management](https://viteplus.dev/guide/package-management) (`onFail` values
  "accepted but not yet differentiated"), [global CLI](https://viteplus.dev/guide/global-cli)
  (`VP_HOME` and data directories).
- [corepack `packageManager`](https://github.com/nodejs/corepack#when-authoring-packages):
  `<name>@<version>+<algorithm>.<hex hash>`; Vite+ checks the same tarball hash when it
  provisions pnpm.
- [pnpm deploy](https://pnpm.io/cli/deploy) (pnpm 12.2+: no `injectWorkspacePackages`
  requirement), [pnpm peer settings](https://pnpm.io/settings/peer-dependencies) and
  [`pmOnFail`](https://pnpm.io/settings/cli#pmonfail).
- [Node release schedule](https://github.com/nodejs/Release/blob/main/schedule.json):
  Node 26 Active LTS since 2026-10-28.
- [Crust build docs](https://crustjs.com/docs/guide/build-and-distribution) and
  [crust module](https://crustjs.com/docs/modules/crust#install): the npm `crust`
  command launches a standalone executable with Bun embedded; `artifact` is
  required since 0.5.0.
