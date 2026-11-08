# Gate 2 (dev runner) and gate 6 (CLI artifacts) — 2026-11-08

**Gate 2 passes. Gate 6 passes.** Nothing is returned to the owner from this stage. One
CLI behaviour was fixed with the supervisor's approval: Crust 0.5.6 only handles SIGINT by
default, so a CLI run by a supervisor has to pass in its own cancellation signal (below).
Logs are in [2026-11-08/gate2/](2026-11-08/gate2/) and [2026-11-08/gate6/](2026-11-08/gate6/).
Each log starts with the exact command and ends with `exit <status>`. Everything ran inside
`nix develop 'path:.'` with Nix Node 26.13.0 and pnpm 12.9.0 (`toolchain.log`).

Added:
- apps/api: `"dev": "vpx --watch src/main.ts"`. `src/main.ts` prints `API_STOPPED` from a
  finalizer (`Effect.acquireRelease`), so tests can see that shutdown released the layers.
  The runner tests are `test/runner/dev.test.ts` (run with `pnpm run test:runner`, Vitest
  project `runner`); their fixtures are `test/runner/{stack.ts,spawn.ts,child.js}`.
- apps/cli: `"dev": "vpx src/cli.ts"`, `"build": "crust build"`, `version` and
  `bin.stack-probe` (`crust build` requires both), and `skill({})` from `@crustjs/skills`.
  `src/cli.ts` now passes an AbortController signal that SIGTERM aborts:
  `app.execute({ signal })`, Crust's documented caller-owned cancellation. Tests:
  `test/runner/dev.test.ts` (`test:runner`) and `test/artifact/artifact.test.ts`
  (`test:artifact`, run after `pnpm run build`).
- `tooling/record-loaded.mjs`: a `node --import` hook. On exit it logs which Effect copy
  and which workspace files the process loaded. `.crust/` is gitignored.
- No dependency, catalog, lockfile or peer-rule change.

Gate 2 (`vpx` is the local bin from vite-plus 1.5.0, `apps/*/node_modules/.bin/vpx`):

| Command | Exit | Log / result |
| apps/api `pnpm run test:runner` before `dev` and `API_STOPPED` existed | 1 | `api-runner-red.log`: no finalizer output; dev script missing |
| apps/api `pnpm run test:runner --reporter=verbose` | 0 | `api-runner.log`, 9 tests (below) |
| apps/cli `pnpm run test:runner` before `dev` existed | 1 | `cli-runner-red.log` |
| same with `dev`, before the SIGTERM wiring | 1 | `cli-runner-sigterm-red.log`: on SIGTERM, both vpx and plain node die by the signal (`code: null`) with the resource log reading `acquired` and no `released` |
| apps/cli `pnpm run test:runner --reporter=verbose` | 0 | `cli-runner.log`, 6 tests (below) |
| apps/api `node …/pnpm-dev-signals.mjs` (SIGINT / SIGTERM to the PID of `pnpm run dev`) | 0 | `pnpm-dev-signals.log`: pnpm forwards both, the app prints `API_STOPPED`, no process left |
| `pnpm install --frozen-lockfile --ignore-scripts` (existing node_modules), lockfile `git diff --exit-code` | 0 | `install-frozen.log` |
| `pnpm peers check && pnpm -r peers check` | 0 | `peers-check.log` |
| `node inspect-resolution.mjs` | 0 | `physical-runtime-resolution.log`: one Effect (`effect@4.1.2`) |
| `pnpm run typecheck` / `pnpm exec vp check` | 0 / 0 | `typecheck.log`, `vp-check.log` (54 files formatted, 41 linted) |
| regressions: root `pnpm run test`, apps/api `test` and `test:runtime`, apps/cli `test:runtime`, apps/web `build` + `test:web` | 0 each | `tooling-tests.log`, `api-portable.log`, `api-runtime.log`, `cli-runtime.log`, `web-browser.log` |

What the runner tests establish:
- **Source runs.** `vpx src/main.ts` and `node --import vite-plus/register src/main.ts`
  serve the typed client. The CLI also runs through its `dev` script and through
  `node --import vite-plus/register`, giving inert `--help` and typed `set`/`get`.
  `@probe/api-client` → `@probe/counter` are `.ts` source exports and resolve through
  the pnpm symlinks to the real `packages/*/src` files. tsconfig `paths` are not used.
- **One Effect copy.** Every runner process, including each watch restart, loads exactly
  one Effect copy, the same one in all of them.
- **Source maps.** Under `vpx` and under `vite-plus/register`, the stack frame points at
  the true `stack.ts` line. If the fixture turns source maps off, the same loader reports
  a different line (the emitted JavaScript), so the source map is what makes the line correct.
- **Watch.** The `dev` script (`vpx --watch`) restarts when `packages/counter/src/http.ts`
  is edited and restored, and again for `src/main.ts`. Each old instance prints
  `API_STOPPED` before the next `API_READY`. The test restores both files in `finally`.
- **Signals.** `vpx` exec's into `node --require …/script-preload.cjs --import
  …/script-register.js <file>` (`process.execve`), so the PID is the app.
  - API: SIGINT and SIGTERM exit 130 with `API_STOPPED`, the port closes, and no process
    carrying the run marker remains. This holds for `vpx`, `vite-plus/register` and the
    watcher; the watcher also exits 130 and leaves no child.
  - CLI `wait`: SIGINT and SIGTERM exit 130 with `acquired\nreleased\n`, under `vpx` and
    under plain node.
- **Bounded propagation.** Under `vpx`, a spawned `node child.js` gets no loader
  (`execArgv: []`, no `NODE_OPTIONS`). `fork()` inherits the loader through execArgv,
  as Vite+ documents.
- **Production form.** Plain `node src/main.ts` (Node's built-in type stripping) serves
  the API without the loader. The production CLI is the gate 6 bundle.

Gate 6 (`crust build`, `runtime: node`, `artifact: package`):

| Command | Exit | Log / result |
| apps/cli `pnpm run build` without a `version` field | 1 | `crust-build-no-version.log`: `package.json version field must be a non-empty string` (`bun` was still on PATH in this run) |
| apps/cli `pnpm run test:artifact` with no `.crust/` | 1 | `artifact-red-unbuilt.log` |
| apps/cli `. no-bun-path.sh; pnpm run build` | 0 | `crust-build.log`: no `bun` on PATH; snapshot plus the `crust:skills` hook (9 files); staged `.crust/root` |
| embedded Bun facts | 0 | `embedded-bun-facts.log` (below) |
| artifact layout and imports | 0 | `artifact-facts.log` |
| apps/cli `pnpm run test:artifact --reporter=verbose` | 0 | `artifact.log`, 5 tests (below) |

- **Embedded Bun.** The host has `bun` at `/etc/profiles/per-user/cyan/bin/bun`, and
  `nix develop` keeps PATH, so `no-bun-path.sh` removes every PATH entry that contains a
  `bun`. Crust then has to use the Bun embedded in `@crustjs/crust-linux-x64`. That file is
  an ELF 64-bit x86-64 executable, dynamically linked, interpreter
  `/lib64/ld-linux-x86-64.so.2`. On this host that path is the nix-ld shim
  (`nix-ld-2.0.7/libexec/nix-ld`), which is the only reason it runs here. A Nix
  derivation must patch it (#35). No local workaround was needed.
- **Artifact.** `.crust/root/package.json` has `bin/stack-probe.js` and
  `files: [bin, skills]`. The bundle (315 KB, `#!/usr/bin/env node`) imports only `node:*`
  builtins and contains no `node_modules` or repo path. The skills are in
  `.crust/root/skills/stack-probe/` (SKILL.md plus 8 command pages). The build also leaves
  the hook output in `.crust/artifacts/skills`.
- **Artifact test.** It copies `.crust/root` to a temp dir that has no `node_modules` or
  workspace above it, and runs it with the Nix Node, with scratch `HOME` and cwd.
  - `import('effect')` from the copy fails, so the bundle runs on its own.
  - `--help` exits 0 with empty stderr and acquires no resource. It lists
    `Source: <copy>/skills/stack-probe`, which is where the runtime `skill()` extension
    resolves skills in a Crust bundle (`resolveArtifactDir`: `<package root>/skills`).
  - The skill files match the build manifest.
  - Against a running API, typed `set 9` / `get` work, with one acquire/release per
    command; invalid input acquires nothing.
  - SIGINT and SIGTERM on `wait` exit 130 with the resource released.

Notes for the owner (not blockers):
- The planning README says skills live at the "documented `.crust/artifacts/skills` build
  location". That directory only holds Crust's hook output. The release artifact is
  `.crust/root`, with the bundle in `bin/` and skills in `skills/`. Gate 5 outputs should
  declare `.crust/root` (or the whole `.crust/`).
- `skill()` defaults to `autoUpdate: true`: a bundled CLI repairs dangling links it owns in
  agent directories (project and global scope) before ordinary commands. The tests isolate
  `HOME` and cwd. Whether a Nix-installed CLI keeps this default belongs to #29/#35.
- Crust 0.5.6 wires only SIGINT to cancellation. A supervised CLI must pass
  `execute({ signal })`, as `src/cli.ts` now does. The supervisor will raise default
  SIGTERM handling upstream with the owner.
- Plain `node src/main.ts` depends on Node's type stripping, which Node refuses for files
  under `node_modules`. A deployed API that installs workspace packages into
  `node_modules` would need a build or bundle step. Not tested; packaging belongs to
  deployment/#35.
- One earlier root `pnpm run test`, run inside a long chained command, hung after `RUN` for
  about 15 minutes and was killed by the tool timeout. It left `tooling/.format-lint-*`
  behind, which was deleted. Two reruns passed in 2.5 s (`tooling-tests.log`). Cause unknown.

# Gate 3 web half and gate 4 — 2026-11-08

**Gate 3 passes.** The Kit 3.1.1 / adapter-node 6.0.1 production build runs as plain
`node build` next to the separate Node API host, driven by project-local Playwright 1.64.1
with the nixpkgs Chromium 156 (`PLAYWRIGHT_BROWSERS_PATH`, no `playwright install`).
**Gate 4 passes except two `--tsgo` false negatives, returned to the owner** (below).
Logs: [2026-11-08/gate3-web/](2026-11-08/gate3-web/) and [2026-11-08/gate4/](2026-11-08/gate4/);
each starts with the exact command and ends with `exit <status>`.

Ported from `047fb07` (behaviour, not Bun mechanics):
- `kit3-bun/*` → `apps/web`. Kit options go to `sveltekit({ adapter })` in a `vite.config.ts`
  that imports `defineConfig` from `vite-plus`; `$lib`-style imports use `#lib/*`
  (`package.json` `imports`). `probe-server.mjs` is gone: `src/hooks.server.ts` registers the
  `sveltekit:shutdown` listener, so the test runs `node build` unchanged. The loopback-only
  `/api/*` forwarder (`fetch(new Request(target, event.request))`) works on Node as written.
- `kit3-bun/browser.spec.ts` → `apps/web/browser.spec.ts`: spawns `node ../api/src/main.ts`,
  `node build` and `node ../cli/src/cli.ts`. The API host now exits 130 on SIGTERM
  (gate 3 server half), so the test expects 130 there; the Kit server exits 0.
- `kit3-bun/check-diagnostics.sh` → `apps/web/check-diagnostics.sh`, extended with rename,
  used-component and `#lib` cases. `tooling/architecture.mjs` + test → Node/Vitest, using
  `parseSync` (`vite/rolldown/utils`) and `ResolverFactory` (`vite/rolldown/experimental`)
  from the Vite+ core instead of `oxc-parser` and `Bun.resolveSync`, and `fs.globSync`.
  `tooling/format-lint.test.ts` now drives `vp fmt` / `vp lint`. `.oxfmtrc.json` /
  `.oxlintrc.json` → `fmt` / `lint` blocks in the root `vite.config.ts`.

Dependency changes: apps/web gains `@probe/api-client` and `@types/node`; the root gains
`svelte` (for `svelte/compiler` in `tooling/architecture.mjs`). Fresh strict install,
frozen reinstall and peer checks pass; the lockfile diff is those three entries only.
`inspect-resolution.mjs` now also loads `@probe/api-client` in the apps/web process.

Gate 3 (web), from `apps/web` unless noted:

| Command | Exit | Log / result |
| fresh `pnpm install --ignore-scripts` (root; lock and node_modules deleted) | 0 | `install-fresh.log` |
| `pnpm install --frozen-lockfile --ignore-scripts` from clean node_modules | 0 | `install-frozen.log` |
| `pnpm peers check && pnpm -r peers check` | 0 | `peers-check.log` |
| `node inspect-resolution.mjs` (root) | 0 | `physical-runtime-resolution.log`: apps/web process loads one TS6-context core, one vitest, one effect |
| `pnpm run build` with a temporary `node:fs` import in a client page | 1 | `build-boundary-red.log`: `Server modules in browser: __vite-browser-external` |
| `pnpm run build` (`vp build`, adapter-node) | 0 | `build.log` |
| inventory check of `build/client/probe-browser-modules.json` | 0 | `bundle-inventory.log`: 319 client modules, shared client source present, no platform-node/sql-pg/drizzle/`packages/db`/`node:` module |
| grep of bare imports in `build/**/*.js` | 0 | `build-externals.log`: only `effect`, `effect/http`, `effect/http-api` stay external |
| `pnpm run test:web --reporter=list` | 0 | `browser.log`: 2 passed (SIGINT, SIGTERM) |
| `pnpm exec playwright test --list && pnpm exec vp test run --passWithNoTests` | 0 | `discovery.log`: Playwright lists the 2 browser tests; Vitest finds no files (`include: src/**/*.test.ts`) |
| browser test (SIGTERM case) with one QueryClient shared across requests | 1 | `red-shared-query-client.log`: concurrent SSR for `beta` lacks `api-owner">beta` |
| same with `staleTime: 0` | 1 | `red-duplicate-read.log`: one browser read of `/api/value` after hydration (expected none) |
| same without `useHydrate` | 1 | `red-no-hydrate-ssr.log`: SSR lacks the API data |
| same with the `/slow` response outlasting `SHUTDOWN_TIMEOUT` | 1 | `red-drain-timeout.log`: `other side closed` |
| same with the forwarder requiring `localhost` | 1 | `red-forwarder-loopback.log`: SSR 500 |
| apps/api `pnpm run test` / `pnpm run test:runtime`, apps/cli `pnpm run test:runtime` after `vp fmt` | 0 / 0 / 0 | `api-portable-after-fmt.log`, `api-runtime-after-fmt.log`, `cli-runtime-after-fmt.log` |

`browser.spec.ts` checks: concurrent cookie-scoped SSR (alpha 11, beta 22) through Kit's
request-specific `fetch` and a per-request QueryClient; hydration with zero browser reads
and one server read per owner; mutation then refresh (one browser read, value 42); CLI and
web share the HttpApi through the Kit forwarder; client navigation keeps the document;
`/api/value` and `/echo` reject invalid payloads with 400; an in-flight `/slow` response
finishes after SIGINT/SIGTERM, the server exits 0 and logs `DRAINED_<signal>`. The `red-*`
runs each apply one temporary edit (shown at the top of the log) and ran before `vp fmt`
reformatted the sources.

Gate 4, from `apps/web` unless noted:

| Command | Exit | Log / result |
| versions | 0 | `toolchain-web.log`: Node 26.13.0, `typescript` 6.0.3 (companion), `@typescript/native` 7.0.2, svelte-check 4.7.8, Oxfmt 0.76.0, Oxlint 1.91.0 |
| svelte-check `--tsgo` (incremental, plain, cache deleted) and the standard engine on a missing `.svelte` import | 0 / 0 / 0 / 1 | `tsgo-missing-import-modes.log` |
| `./check-diagnostics.sh <dir>`, twice | 0 / 0 | `diagnostics-run1.log`, `diagnostics-run2.log`; per-step logs in `diagnostics-run{1,2}/` |
| root `pnpm run typecheck` (TS 7 over apps/api, apps/cli, packages) | 0 | `typecheck.log` |
| root `pnpm exec vp fmt --check` before formatting | 1 | `fmt-check-red.log`: 15 files, incl. the ported `+page.svelte` / `+layout.svelte` and the server-half sources |
| root `pnpm exec vp fmt` then `pnpm exec vp fmt --check` | 0 / 0 | `fmt-write.log`, `fmt-check.log`: 47 files |
| root `pnpm exec vp lint` | 0 | `lint.log` |
| root `pnpm exec vp check` | 0 | `vp-check.log`: 47 files formatted, 34 linted |
| `pnpm run check` after all edits | 0 | `web-check-final.log` |
| root `pnpm run test tooling/architecture.test.ts` with the unmodified Bun `architecture.mjs` | 1 | `architecture-red.log`: `oxc-parser` not installed (and it uses `Bun.Glob`) |
| root `pnpm run test tooling/format-lint.test.ts` before `categories.correctness: 'error'` | 1 | `format-lint-red.log`: Oxlint reports `no-const-assign` as a warning and exits 0 |
| root `pnpm run test --reporter=verbose` | 0 | `tooling-tests.log`: architecture (9 allowed files, 12 fixtures rejected: server import from TS/Svelte instance/module scripts, re-export, dynamic and `import()` type, relative and tsconfig-path shortcuts, computed import, `require`, Svelte syntax error, type-only cycle); format/lint (Svelte red → `vp fmt` → green; `vp lint` rejects a TS error, a type-only cycle and a Svelte `<script>` error) |

Diagnostic sequence (`--tsgo --incremental`, `--fail-on-warnings`), each red then green:
TS error (02), Svelte script type error (03), a11y `a11y_missing_attribute` (04), compiler
syntax error (05), renamed file reports only the new name (06), deleted file leaves no stale
diagnostic (07), relatively imported component prop error (09, green at 08/11), final green (13).

Returned to owner (gate 4), not worked around; logs `10-…-gap.log` and `12-…-gap.log`:
- A relative import of a `.svelte` file that no longer exists (component renamed, importer
  not updated) passes `--tsgo`, with or without `--incremental` and with the cache deleted
  (`tsgo-missing-import-modes.log`, exits 0 / 0 / 0). The TS6 standard engine reports
  `Cannot find module '../../lib/Badge.svelte'`. The import
  appears to fall back to the ambient `*.svelte` shim; same family as language-tools#3142,
  #3170 and #3174 (b). No exact upstream issue found by title search.
- language-tools#3142 reproduces: a component imported through `#lib/*.svelte` with a wrong
  prop type passes `--tsgo`; the standard engine reports `Type 'string' is not assignable to
  type 'number'`. The fixture imports
  components relatively, as recommended while #3142 is open.
The standard-engine runs are comparison only; TS6 is not used as a second checker.

Not hit: #3157 (deleted components under non-incremental `--tsgo`; the gate uses
`--incremental`) and #3185 (step 05 exits 1). Oxlint lints Svelte `<script>` blocks only;
the format/lint test shows a template `const` reassignment passes `vp lint`, so no Svelte
template-lint coverage is claimed (svelte-check covers templates). Type-aware linting
(`typeAware`/`typeCheck`) is not enabled.

Notes:
- adapter-node 6 bundles devDependencies and Svelte libraries, not other `dependencies`:
  `build/` imports `effect` at runtime, so `node build` needs apps/web's node_modules.
  Packaging the web artifact belongs to deployment/#35.
- The architecture gate is exercised on its fixture tree only. On the real probe it would
  need Kit's virtual modules (`$app/*`, `./$types`) to resolve; not attempted.
- Not run here: gate 2 (`vpx`), Vite Task caching (gate 5), `crust build` and skills (gate 6).

# Gate 3, server half — 2026-11-08

**Passes.** Native Effect/Postgres checks, the Node API host and the Crust CLI run on
Nix Node 26.13 through `vp test` (Vitest 5.1.0, `@effect/vitest` 4.1.2) and plain `node`.
Logs are in [2026-11-08/gate3-server/](2026-11-08/gate3-server/); each starts with the
exact command and ends with `exit <status>`. The Kit/browser half of gate 3 is not done.

Ported from `047fb07` (behaviour, not Bun mechanics):
- `packages/{counter,auxiliary,api-client,db}` under `@probe/*`. Imports moved to
  `effect/http` and `effect/http-api`.
- One schema collection and one history. The stack fixture's separate `migrations/`
  is gone: `probe_records` now lives in `packages/auxiliary/src/schema.ts`. After
  `drizzle-kit up` (v8 → v9 snapshot), generate reported no change; adding the table
  produced `20261108065341_probe_records` (same SQL as the old stack migration); a
  repeat generate reported no change.
- `stack/runtime/sql.test.ts`, `restore.sh`, `migrate.ts`, `db.ts` → `apps/api`
  (`test/runtime/sql.test.ts`, `test/runtime/restore.test.ts`, `src/migrate.ts`,
  `src/db.ts`). `stack/api.ts` + `serve.ts` → `apps/api/src/{api,main}.ts` on
  `NodeHttpServer` + `HttpRouter.serve`. `stack/cli.ts` + `runtime/cli.test.ts` →
  `apps/cli`. `portable/clock.test.ts` → `apps/api/test/portable/`.
- Postgres is a throwaway Nix `postgresql_18` 18.6 cluster from `with-postgres.sh`
  (temp dir, 127.0.0.1, random port, deleted on exit; `pg-cleanup.log`), not Docker.

Differences from the Bun fixture, all observed here:
- No `pg`: the out-of-band observer is a second `PgClient` layer with its own
  `application_name`.
- Runtime SQL tests use `it.live`. Under `it.effect` the TestClock never fires
  `Effect.timeout`, so the interruption check waited the full 10 s `pg_sleep`.
- `Effect.never` holds no Node handle: `await Effect.runPromise(Effect.never)` exits 13
  (unsettled top-level await, `effect-never-node.log`). The CLI `wait` command now
  sleeps on a real timer (`Effect.sleep('1 hour')`) until SIGINT.
- The API host exits 130 on SIGTERM (Effect `runMain` default teardown for an
  interrupted main fiber). A service unit must treat 130 as a clean stop or the host
  needs a custom teardown; that choice belongs to deployment.
- Not ported in this stage: skill generation and the CLI build (later stage), and
  `runtime/identity.test.ts` (covered by `inspect-resolution.mjs`, whose apps/api and
  apps/cli entries now also load `@probe/api-client` and their test entries).

| Command (in `nix develop 'path:.'`) | Exit | Log / result |
| fresh `pnpm install --ignore-scripts` (lock and node_modules deleted) | 0 | `install-fresh.log`: 8 workspaces, strict peers |
| `pnpm install --frozen-lockfile` from clean node_modules | 0 | `install-frozen.log` |
| `pnpm peers check` / `pnpm -r peers check` | 0 / 0 | `peers-check.log` |
| `node inspect-resolution.mjs` | 0 | `physical-runtime-resolution.log`: effect 1 physical copy; api/cli processes load one TS7 core, one vitest, one effect; `expect` identity true in apps/api |
| `pnpm run generate` (packages/db) before `up` | 1 | `drizzle-generate-before-up.log`: snapshot not latest, run `drizzle-kit up` |
| `pnpm run up` (packages/db) | 0 | `drizzle-up.log` |
| `pnpm run generate` after up / after adding `probe_records` / repeat | 0 / 0 / 0 | `drizzle-generate-after-up.log` no change; `drizzle-generate-records.log` new migration; `drizzle-generate-repeat.log` no change |
| `pnpm run test:runtime` (apps/api) before `probe_records` existed | 1 | `sql-red.log`: red; `records` undefined and table missing (the test still used `it.effect` then) |
| `pnpm run test --reporter=verbose` (apps/api, portable project) | 0 | `portable.log`: scoped TestClock finalizer |
| `pnpm run test:runtime --reporter=verbose` (apps/api) | 0 | `api-runtime.log`: codecs (null/timestamptz/jsonb/text[]) + Effect Schema decode, bound hostile parameters, rollback, repeat migration = same history, interruption (150 ms timeout, connection healthy < 2.5 s, no active `pg_sleep`), zero app connections after Layer close; failed migration exits non-zero, no table, history unchanged; typed client per-request fetch/cookie isolation, invalid payload 400, SIGTERM exit 130 in < 3 s with an idle keep-alive, port closed; pg_dump/pg_restore rows + history identical |
| `pnpm run test:runtime` (apps/cli) before `src/cli.ts` existed | 1 | `cli-red.log` |
| `pnpm run test:runtime --reporter=verbose` (apps/cli) | 0 | `cli-runtime.log`: inert help (no resource, no API request), invalid input (stderr only, no resource, 0 requests), typed get/set/get, clean stdout/stderr, acquire/release per command, SIGINT exit 130 with finalizer |
| `pnpm run typecheck` (root, `tsc` 7.0.2 `--noEmit`) | 0 | `typecheck.log` |
| same with a temporary wrong payload type | 1 | `typecheck-negative.log`: TS2322 |
| `node src/migrate.ts` with a non-local URL / with no URL | 1 / 1 | `db-guard-negative.log`, `db-guard-unset.log` |

Lockfile note: the fresh install re-resolved the TS7-context `@vitest/browser` and
`@vitest/browser-preview` to the TS7-context Vitest (they referenced the TS6-context
Vitest before). Runtime identity still passes in every process.

Not run here: gate 2 (`vpx`), the Kit/adapter-node browser half, Oxlint/Oxfmt and
architecture negatives, Vite Task caching, `crust build` and skills.

# Gate 1 refresh — 2026-11-08

**Gate 1 passes.** Logs are in [2026-11-08/](2026-11-08/).

Changes from 2026-11-02, all newest stable at least 24h old at 2026-11-08 06:44Z:
- Vite+ 1.4.0 → 1.5.0 (core alias 1.5.0, still versioned 1.x; vite-plus#2806 open), Vitest 5.0.5 → 5.1.0.
- effect/@effect/* 4.1.1 → 4.1.2 (a fresh install had started resolving
  `@effect/platform-node-shared@4.1.2`, which needs `effect ^4.1.2`), svelte-check 4.7.8, @tanstack/svelte-query 6.4.1.
- nixpkgs `1c89083` → `f9a75f4`; Node 26.13.0, pnpm 12.9.0 and playwright-driver 1.64.1 unchanged, so `@playwright/test` stays 1.64.1.
- apps/web declares `vite-plus` (owner decision): its processes resolve Vite+, Kit,
  the Svelte plugin and vitefu to the same TS6-context core.
- `inspect-resolution.mjs` requires one Effect copy on disk and one copy of each of
  Effect, Vitest and the core per process. Core and Vitest keep one copy per
  TypeScript context on disk until the TS6 companion is removed.

| Command | Exit | Result |
|---|---|---|
| `nix flake update` | 0 | nixpkgs `f9a75f4` |
| fresh `pnpm install` without the peer exception | 1 | the same 5 consumers fail: vitest@5.1.0, @vitest/mocker@5.1.0, vitefu@1.1.3, @sveltejs/vite-plugin-svelte@7.3.1, @sveltejs/kit@3.1.1 |
| fresh `pnpm install` with re-derived entries (`>vite`: 1.5.0) | 0 | strict peers |
| `pnpm install --frozen-lockfile` from clean node_modules | 0 | |
| `pnpm peers check` / `pnpm -r peers check` | 0 / 0 | |
| throwaway consumer peering `vite@^7` (fresh install) | 1 | still rejected; cleanup frozen install + peers check exit 0 |
| `node inspect-resolution.mjs` | 0 | effect 1 physical copy; root process: core TS7, vitest, effect, shared `expect`; apps/web process: core TS6, vitest, effect; api/cli: effect only |

Not run here: `pmOnFail` and Crust embedded-Bun checks (unchanged since 2026-11-02), browsers, builds, gates 2-6.

# Gate 1 upgrade — 2026-11-02

**Returned to owner: Vite+ core has two physical copies.** Strict fresh install,
frozen reinstall and `pnpm peers check` pass with the owner-approved narrow peer
exception. Effect and Vitest each have one physical and runtime copy. No
workaround was applied for the core duplicate. Gates 2-6 not started; `apps/*`
and `packages/db` are manifests only.

Logs are in [2026-11-02/](2026-11-02/); hashes of the checked-in inputs are in
`2026-11-02/checkpoint.sha256`. Older files in this directory are history.

## Version changes

Newest stable version at least 24 hours old on 2026-11-02 ~06:40Z (registry
re-checked at run time; `minimumReleaseAge: 1440`).

| Package | Before | Now |
| --- | --- | --- |
| Node (Nix) | 24.20.0 (`nodejs_24`, pinned rev) | 26.13.0 Lithium LTS (`nodejs_26`, `nixos-unstable` locked at `1c89083`) |
| pnpm (Nix) | 12.3.4 (`pnpm`) | 12.9.0 (`pnpm_12`; npm has 12.16.1, nixpkgs lags) |
| vite-plus / core alias | 1.0.0-rc.0 | 1.4.0 |
| vitest | 5.0.1 | 5.0.5 (Vite+ 1.4.0 bundled) |
| effect, @effect/platform-node, sql-pg, vitest | 4.0.0-rc.117 | 4.1.1 (4.1.2 is under 24 h old) |
| drizzle-orm, drizzle-kit | 1.0.0-rc.5-ab785fc | 1.0.0-rc.5 (tagged) |
| @sveltejs/kit / adapter-node | 3.0.0-next.27 / 6.0.0-next.12 | 3.1.1 / 6.0.1 |
| svelte / vite-plugin-svelte | 5.57.1 / 7.3.0 | 5.57.3 / 7.3.1 |
| svelte-check | 4.7.6 | 4.7.7 (4.7.8 eligible after 2026-11-02 18:04Z) |
| @tanstack/svelte-query | 6.2.4 | 6.3.6 (6.3.7 eligible after 2026-11-02 10:08Z) |
| @playwright/test | 1.63.0 | 1.64.1 (= nixpkgs `playwright-driver`) |
| Crust core / extensions / skills | 0.4.1 | 0.5.6 |
| @crustjs/effect | 0.1.3 | 0.2.3 |
| @crustjs/crust | absent | 0.5.6 (apps/cli devDependency) |
| typescript / svelte-api typescript | 7.0.2 / 6.0.3 | unchanged; `@typescript/native` only in apps/web |
| Removed | | `@nubjs/runner`, `alchemy` + `infra/`, `pg`, root `@typescript/native`, Crust `minimumReleaseAgeExclude` |

`pg` is removed because `@effect/sql-pg` 4.x ships its own client, drizzle's
effect-postgres driver does not import `pg`, and no workspace needs it at gate 1.
`drizzle-kit` moved to the new `packages/db` (`@probe/db`). `@types/node` was not
added: no workspace typechecks Node code yet.

## Commands and outcomes

All from `prototypes/node-vite-nub/`; installs use `--ignore-scripts`.

| Command | Exit | Log / outcome |
| --- | --- | --- |
| `nix flake update --flake 'path:.'` | 0 | `nix-flake-update.log`: nixpkgs `00455b0` → `1c89083` (2026-10-30) |
| toolchain check before `packageManager` was changed | 0 | `nix-toolchain-before-pin.log`: Nix pnpm 12.9.0 silently ran 12.3.4 from `packageManager` (default `pmOnFail: download`) |
| toolchain check (`node --version`, LTS, `pnpm --version`, paths, Playwright env) | 0 | `nix-toolchain.log`: Node v26.13.0 Lithium, pnpm 12.9.0, browsers path set, `playwright-driver` 1.64.1 |
| `pnpm --version` with `packageManager: pnpm@12.3.4` (temp copy) | 1 | `pm-on-fail-negative.log`: `ERR_PNPM_BAD_PM_VERSION`; `pmOnFail: error` enforces the pin |
| fresh `pnpm install` without the peer exception | 1 | `install-fresh-no-exception.log`: `ERR_PNPM_PEER_DEP_ISSUES`, five consumers (below) |
| fresh `pnpm install` (lockfile and node_modules deleted) | 0 | `install-fresh.log`: strict peers, 168 packages |
| `pnpm install --frozen-lockfile` from clean node_modules | 0 | `install-frozen.log` |
| `pnpm peers check` and `pnpm -r peers check` | 0, 0 | `peers-check.log`: no issues |
| narrow-exception negative test, fresh install + `pnpm -r peers check`, peer `^7.0.0` | 1, 1 | `narrow-exception-negative.log` |
| same with peer `^8.0.0` | 1, 1 | same log: unlisted consumers fail even on a Vite-8 range |
| after removing the throwaway packages: frozen install, `pnpm -r peers check` | 0, 0 | same log; lockfile restored byte-identical (`cmp`) |
| `node inspect-resolution.mjs` | 1 | `physical-runtime-resolution.log`: fails only on two core copies |
| `pnpm exec crust --version` in `nix develop -i` (no host `bun` on PATH) | 0 | `crust-embedded-bun.log`: `crust v0.5.6` via embedded Bun |
| `python3 preflight.py` | 0 | `preflight.log`, registry JSON and `candidate-summary.json` in `2026-11-02/` |

Every command above ran inside `nix develop 'path:.'` except `nix flake update`
and the `nix eval` / `nix run nixpkgs#file` / `readlink` lines in the logs.

## Narrow peer exception

The fresh install without an exception logged exactly these failures
(`install-fresh-no-exception.log`), each `unmet peer vite`, `Installed: 1.4.0`:

| Entry in `peerDependencyRules.allowedVersions` | Logged range |
| --- | --- |
| `'@sveltejs/kit@3.1.1>vite': 1.4.0` | `^8.0.12: @sveltejs/kit@3.1.1` |
| `'@sveltejs/vite-plugin-svelte@7.3.1>vite': 1.4.0` | `"^8.0.0-beta.7 \|\| ^8.0.0": @sveltejs/vite-plugin-svelte@7.3.1` |
| `'@vitest/mocker@5.0.5>vite': 1.4.0` | `"^6.0.0 \|\| ^7.0.0 \|\| ^8.0.0": @vitest/mocker@5.0.5` |
| `'vitefu@1.1.3>vite': 1.4.0` | `"^3.0.0 \|\| … \|\| ^8.0.0": vitefu@1.1.3` |
| `'vitest@5.0.5>vite': 1.4.0` | `"^6.4.0 \|\| ^7.0.0 \|\| ^8.0.0": vitest@5.0.5` |

No `vitest` peer failed, so there is no `>vitest` entry. Core 1.4.0 declares
`bundledVersions.vite` 8.3.5, which satisfies every logged range; the failure is
the alias-version comparison tracked in vite-plus#2806.

Negative test: throwaway `packages/vite7-probe` (peer `vite`) injected into
throwaway `packages/vite7-host` (depends on `vite: catalog:`). Fresh strict install
fails with `unmet peer vite … Installed: 1.4.0 … @probe/vite7-probe@0.0.0` for
`^7.0.0` and for `^8.0.0`. Both packages were removed afterwards.

An install over an existing lockfile (preliminary attempt; no transcript was kept)
reported "Already up to date" and exited 0 with the throwaway packages present; only a fresh install validates peers. Frozen
success is still not evidence of strict peer resolution.

## Identity findings

`inspect-resolution.mjs` now records physical providers (real directory each
declaring package links to) and runtime copies (a resolve hook while importing
each workspace's identity-relevant entries in one Node process per workspace).

- **effect: 1 physical copy** (`effect@4.1.1`) for all 10 consumers, including
  Crust's adapter, platform-node(-shared), sql-pg, `@effect/vitest`, drizzle-orm
  and all four workspaces. Runtime: one copy in every process.
- **vitest: 1 physical copy.** Consumers: `@effect/vitest`, `vite-plus`,
  `@vitest/browser`, `@vitest/browser-preview`, `@vitest/ui` and the root. At
  runtime `@effect/vitest`, `vite-plus/test` and `vitest` share one `expect`.
  The old second copy is gone: every Vitest consumer is now in the root's TS7
  peer context, and nothing in apps/web's TS6 context depends on Vitest.
- **vite (core alias): 2 physical copies.** Core has an optional `typescript`
  peer (`^5 || ^6 || ^7`). The root, `vite-plus`, `vitest` and `@vitest/mocker`
  use the TS 7.0.2 context; apps/web, Kit, the Svelte plugin and vitefu use the
  TS 6.0.3 (`svelte-api`) context. Each process that imported core (root and apps/web; the API and CLI processes
  loaded only Effect) loaded one core copy, but
  a Vite+ command in apps/web would load core from `vite-plus` (TS7) while Kit's
  plugin imports core (TS6). Per the stop rule this is returned to the owner; no
  override, dedupe setting or catalog change was tried.

## Crust embedded Bun

`@crustjs/crust` 0.5.6 has no install script; its Node launcher spawns
`@crustjs/crust-linux-x64/bin/crust-bun-linux-x64`, a generic dynamically linked
ELF (interpreter `/lib64/ld-linux-x86-64.so.2`). It ran here (`crust --version`)
with no `bun` on PATH because this host's `/lib64/ld-linux-x86-64.so.2` is the
nix-ld shim. Inside a Nix derivation it will need `autoPatchelfHook` (#35). No
`crust build` was run: there is no CLI source yet.

## Not checked

No application code, typecheck, lint/format, tests, `vpx`, SQL, browser or Vite
Task gate ran. Playwright browsers were only listed, not launched. aarch64-darwin
not covered. pnpm docs mark `peerDependencyRules` deprecated in favour of `:peer`
overrides (12.17+); it works on 12.9.0.

---

# Prerequisite checkpoint — 2026-09-24

**Blocked on Vite alias peer validation; physical Vitest inventory also has two paths.**
No compatible stack or Nub adoption declared. Issue #32 remains claimed/open.
The owner chose upstream-only investigation; [findings](upstream-investigation.md)
establish no verified strict-peer solution for the current published bundle.

Worktree: `/home/cyan/dev/github.com/chenxin-yan/os-prototypes/node-vite-nub`.
Branch: `probe/node-vite-nub`, base `1b2304b`. Assets are local, uncommitted and
unpublished. Main and the original Bun probe remain unchanged/clean.

## Executed commands and outcomes

Commands below run from `prototypes/node-vite-nub/` in that worktree.

| Command | Exit | Evidence / interpretation |
| --- | --- | --- |
| `python3 preflight.py` | 0 | `../preflight.log`, registry JSON here; metadata/archive integrity only |
| `nix flake lock 'path:.'` | 0 | `../flake.lock`; nixpkgs `00455b0a3690d3f5dc61e9aef4277dc86235b73f` |
| Initial `nix develop 'path:.' …` | 1 | `nix-toolchain.log`; probe-author mistake: Rust pnpm package has no `nodejs` override argument |
| Corrected toolchain command below | 0 | `nix-toolchain-final.log`: Nix Node 24.20.0 / Krypton LTS and pnpm 12.3.4 |
| `nix develop 'path:.' -c pnpm install --ignore-scripts` | 1 | `install.log`: four Crust versions fail the 24-hour release-age gate |
| Same command after owner-approved exact age exceptions | 1 | `install-approved-age.log`: age passes; Vite peer requirements fail |
| Same command with official ranged `vite@*` / `vitest@*` overrides | 1 | `install-official-ranged.log`: same Vite peer failure |
| `nix develop 'path:.' -c pnpm install --frozen-lockfile --ignore-scripts` | 0 | `frozen-install.log`: **resolution skipped**; does not erase the fresh-install peer failure |
| `nix develop 'path:.' -c node inspect-resolution.mjs` | 1 | `physical-resolution.log`: one Effect path across 22 installed dependency consumers, **two physical Vitest paths**; inventory, not live runtime identity |
| `nix develop 'path:.' -c pnpm -r peers check` | 1 | `peers-check.log`: explicit peer validation fails after the frozen installation |

Toolchain command:

```sh
nix develop 'path:.' -c bash -c 'set -eu; node --version; node -p "JSON.stringify({execPath:process.execPath,lts:process.release.lts})"; pnpm --version; command -v node pnpm'
```

The shell provides Node/pnpm only; this is not a hermetic environment or full Nix
distribution proof. All installation attempts explicitly disabled lifecycle scripts;
none were approved or tested. The resolution inspector reads manifests and uses
Node resolution/realpaths without loading application or infrastructure modules.

## Release-age decision — resolved by the owner

Initial installation rejected Crust core/extensions/skills 0.4.1 and Effect adapter
0.1.3 as younger than 24 hours. The owner explicitly approved **only those four
exact exceptions** in this probe. `minimumReleaseAge: 1440`, strict age enforcement
and strict peers remain enabled. The exception is not permission to weaken peers,
patch packages, downgrade candidates or change the runtime/runner.

## Confirmed peer-validation blocker

With the documented core alias, pnpm sees `vite` as
`@voidzero-dev/vite-plus-core@1.0.0-rc.0`. Consumers require Vite-version ranges:

- Vitest 5.0.1 and its mocker: Vite 6/7/8 ranges.
- vitefu 1.1.3, Svelte Vite plugin 7.3.0 and Kit 3.0.0-next.27: ranges including Vite 8.
- Alchemy/cloudflare-runtime 2.0.0-beta.79: ranges including Vite 8.

The unmodified core manifest declares `bundledVersions.vite: 8.3.0`. This is an
observed alias/package-metadata validation mismatch, **not an observed Vite 8
runtime incompatibility**. Both the local-CLI bare override and migration-rules
`@*` override forms fail strict installation. Current configuration retains `@*`
so catalog importer references are preserved, following upstream migration rules.

[Upstream Vite+ #1021](https://github.com/voidzero-dev/vite-plus/issues/1021)
records the same class of mismatch. Maintainers recommend `peerDependencyRules`
`allowAny`; their comments are saved in `vite-plus-1021.json`. That broad exception
would stop validating actual Vite compatibility, so it has **not** been added.
Neither has `strictPeerDependencies: false`, a `.pnpmfile` hook, a manifest patch,
or an independently installed Vite substitution.

**Owner decision: investigate upstream only, without local peer exceptions.**
The shipped Vite+ migrator itself installs blanket `allowAny` / `allowedVersions`
rules; pnpm 12.3.4's source confirms the alias-version comparison and skipped peer
validation on frozen installs. A published supported strict-peer solution was not
established. See [the version-matched investigation](upstream-investigation.md).
The owner subsequently authorized publishing the support request:
[Vite+ #2806](https://github.com/voidzero-dev/vite-plus/issues/2806). Its body and
open state were verified; `upstream-issue.md`, `reproduce-strict-peers.sh` and
`minimal-strict-peers.log` preserve the report and framework-free reproduction.
Both minimal install and explicit peer check exit 1. No patch or workaround applied.

## Frozen success is not acceptance

After strict resolution failed, pnpm still left an application lockfile and linked
packages. Frozen reinstall exits 0 with “resolution step is skipped.” Therefore
its green exit is **not** evidence that fresh strict peer resolution passes.
The first age-failed run had only a 101-line package-manager/environment lock;
subsequent attempts expanded the same file into the application dependency graph.
The current catalog/lock hashes are in `checkpoint.sha256`, but no authoritative
immutable **passing** catalog exists yet.

## Physical identity finding

`inspect-resolution.mjs` checks installed dependency/peer consumers. The present
install resolves one Effect 4.0.0-rc.117 path across 22 dependency consumers,
including native Drizzle, Crust's adapter, Effect's helper and Alchemy integrations.
It resolves **two physical Vitest 5.0.1 paths**, despite exact version alignment.
The helper and Vite+ currently point at the same one; browser/browser-preview
consumers span both. Lockfile peer contexts show Vite core instantiated with TS6
and TS7 separately and corresponding Vitest contexts. Runtime state identity and
all API/CLI/web workspace routes remain untested; do not confuse matching version
strings or this limited physical inspection with the full identity gate.

## Other source observations, not executed gates

- Vite+ 1.0.0-rc.0 bundles Vitest 5.0.1, Oxlint 1.85.0 and Oxfmt 0.70.0.
- Standalone Nub candidate: 0.9.3. Metadata/archive inspected, but no source-export,
  symlink/tsconfig, source-map, watch/restart, propagation or signal check ran.
  Recommendation: **not adopted; evaluation blocked by prerequisite failure**.
- Published `@crustjs/crust@0.4.1` still uses Bun for compilation/snapshots, including
  Node artifacts (`resolveBunBuildRunner` in its unmodified `dist/index.js`). This
  is confirmed source behavior, not a build reproduction. That builder package
  is not in the candidate catalog. Account for it before selecting the CLI build
  path; no Bun exception or Crust patch is authorized. Selected core/skills and
  Vite+ bundling still need executable evaluation.

## Remaining acceptance gates

All issue checkboxes remain unchecked. Full strict installation, runtime identity,
SQL/migrations/restore/cleanup, shared HttpApi/SSR/browser, diagnostics/stale cleanup,
architecture/browser safety, Vite Task cache/shutdown behavior, Nub and standalone
Node CLI artifacts remain unverified. No historical pass was reused as Node proof.

No real account/credentials, database/container, hosted provisioning, production
scaffold, deployment or verification-pointer change. No application runtime tests,
typecheck, lint/format, SQL, browser or cache gates were run. Python syntax, JSON
manifest/flake-lock parsing, authored evidence whitespace and checkpoint hash checks
passed; these are evidence hygiene, not application compatibility tests.

## Sources

- [Vite+ local alignment](https://viteplus.dev/guide/local-cli#manual-installation)
- [Vite+ ranged override rules](https://viteplus.dev/guide/migrate-rules#vite-and-overrides)
- [Upstream alias mismatch and workaround](https://github.com/voidzero-dev/vite-plus/issues/1021)
- [pnpm 12 peer validation](https://pnpm.io/settings/peer-dependencies)
- [pnpm 12 release-age settings](https://pnpm.io/settings/dependency-resolution#minimumreleaseage)
- [Nub standalone runner 0.9.3](https://github.com/nubjs/nub/blob/v0.9.3/npm/runner/README.md)
- [Crust build/runtime distinction](https://crustjs.com/docs/guide/build-and-distribution#programmatic-builds)
- [Node support schedule](https://github.com/nodejs/Release/blob/main/schedule.json)
