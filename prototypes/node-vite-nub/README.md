# Node / Vite+ probe — issue #32, and the desktop probe for issue #35

**Issue #35 status (2026-11-14, final pass):** the requirement-by-requirement result is in
[Issue #35: requirement by requirement](#issue-35-requirement-by-requirement-final-pass-2026-11-14),
measured at the final code commit `a626594` on both platforms. `sync run` now exits as soon as its
shutdown is done (Q49), so a stop during a hung reachability probe takes 0.25 s on Linux and 0.21 s
on macOS instead of about 10 s. Still returned to the owner:

- graceful stop during a hub submission (a production requirement, Q45);
- the root identity across reboots (Q43, a Sync specification condition);
- macOS network-interface loss (not run);
- the unposted Home Manager draft;
- the branch push.

Unsandboxed darwin builds are an accepted limit until Nixpkgs ships pnpm ≥ 12.19 (Q50).

**Issue #32 status (2026-11-08, final cleanup pass): gates 1–6 pass. No #32 owner decision is pending: the
pnpm that `vp run` provisions for tasks is accepted as Vite+'s model (Q37); one observation
(the Kit `/api` forwarder answers an API connection reset with an unretried 500) is in RESULTS. Two owner-accepted
known limits stay in place: the two `--tsgo` false negatives (Q31; tripwired so an upstream fix
fails the run) and the Kit whole-environment fingerprint (Q32; local cache only, never shared).**
`./verify.sh` runs gates 1–6 from a committed git tree with clean build state; it passed twice in
a row in a fresh clone of `a30b2fb` (see [Final gate table](#final-gate-table)). It needs
registry network access. Strict fresh install, frozen reinstall and
`pnpm peers check` pass with the owner-approved narrow Vite peer exception. Effect has one
physical and runtime copy. While apps/web keeps the TS6 Svelte companion, the Vite+ core and
Vitest have one copy per TypeScript context on disk, and every process loads exactly one of
each (owner-approved criterion). The web app follows ADR-0014's query policy (5 s freshness
and poll, AbortSignal cancellation, one transient read retry). The API ships as a `vp pack`
release build, deployed with `pnpm deploy --prod` and run from outside the repository.
Packages own their tasks, except apps/web's, which stay root tasks while the TS6 companion
exists (one core per process). See [evidence/RESULTS.md](evidence/RESULTS.md).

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
  `engines.pnpm` is `12.9.0`. `engines.node` is `^26`.
- Which pnpm runs (owner decision Q37): Nix supplies Node and the pnpm for direct commands
  (`pnpm install`, `pnpm deploy`, `verify.sh`); `pmOnFail: error` makes the Nix pnpm fail on any
  other pinned version instead of switching. `vp run` tasks use Vite+'s own pnpm of the same
  pinned version: `vp run` provisions it into Vite+'s data dir (`~/.local/share/vite-plus`, or
  `VP_HOME`), checks it against the pinned hash, and puts it first on task PATH. That needs the
  network once per data dir. For #35: offline Nix derivation builds must call `vp build` /
  `vp pack` directly, not through `vp run`.
- Vite+ 1.5.0 (stable) with `vite: npm:@voidzero-dev/vite-plus-core@1.5.0` and
  Vitest at Vite+'s bundled 5.1.0, aligned by the `vite@*` / `vitest@*` overrides.
- Dev runner: Vite+'s bundled `vpx` (local bin, no global CLI), plus
  `node --import vite-plus/register` (1.5) for tools that start Node themselves. Nub
  removed. `dev` scripts: apps/api `vpx --watch src/main.ts`, apps/cli `vpx src/cli.ts`.
- API build: `vp pack` (Vite+'s bundled tsdown) to `apps/api/dist` (`main.mjs`,
  `migrate.mjs`, the migration history). Workspace packages are devDependencies and are
  inlined; npm dependencies stay external (`deps.onlyImport` rejects anything else). Release
  copy: pnpm 12's `pnpm --filter @probe/api --prod deploy <dir>` (since 12.2 no
  `injectWorkspacePackages` needed); `files: ["dist"]`.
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
  runs TS 7 `tsc --noEmit` over apps/api, apps/cli, packages and `tooling/` (`allowJs`, so
  the `.mjs` tooling modules give the tests their types).
- Effect `runMain` exits 130 when SIGTERM interrupts the API host. A systemd unit needs
  `SuccessExitStatus=130` (or a custom teardown); recorded for #35.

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
- `apps/cli`: Crust CLI (`src/cli.ts`, with `skill()`; SIGTERM cancels through
  `execute({ signal })`) over `@probe/api-client`. Tasks: `build` (`crust build`, cached,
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

## Approved peer exception

`peerDependencyRules.allowedVersions` lists one entry per consumer whose `vite`
peer failed fresh strict install only because pnpm compares the alias version
(1.5.0) with Vite ranges: Kit, the Svelte Vite plugin, vitefu, Vitest and its
mocker, each pinned to its exact version and to core 1.5.0. This is an
owner-approved temporary exception for
[vite-plus#2806](https://github.com/voidzero-dev/vite-plus/issues/2806); remove it
when vite-plus-core versions match Vite's major. Any other consumer still fails
(negative test re-run on the current lockfile: `evidence/2026-11-08/fix/item5/gate1-negatives/`).
The blanket `allowAny` rules and toolchain `minimumReleaseAgeExclude` list written by
`vp migrate` are not used.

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
   _Passes 2026-11-08 (`evidence/2026-11-08/gate4/`). Two `--tsgo` false negatives
   (missing `.svelte` import, `#lib` component props, language-tools#3142) are accepted
   upstream limits (Q31), tripwired in `check-diagnostics.sh` (`fix/q31/`). The
   architecture gate runs on its fixture tree only. Non-gating trial (Q36): the same cases
   under svelte-check's `--tsgo-experimental-api` (an experimental API that "might break without
   warning"; it cannot run with `--incremental`) catch all of them, both gaps included
   (`fix2/q36/`, verify step web-diagnostics-trial). Selecting it is the owner's later decision._
5. Vite Task ordering, inputs, environment invalidation, restored web/CLI/skill
   outputs, uncached persistent shutdown and side effects.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate5/`, re-proved after the move to package
   tasks in `fix/item3/`; apps/web tasks stay root tasks while the TS6 companion exists). Kit tasks fingerprint the whole environment, accepted for the local
   cache only (Q32)._
6. Node CLI artifacts outside the dependency tree; publish evidence only for
   passing gates. No full Nix distribution, cloud/private data or deployment.
   _Passes 2026-11-08 (`evidence/2026-11-08/gate6/`): embedded Bun via nix-ld, no `bun` on PATH;
   skill content and inert generation in `fix/item5/`._

A failure or unreviewed semantics returns to the owner. No peer suppression beyond
the approved exception, incompatible overrides, dependency patches, alternate
runtime, framework or orchestrator. No verification pointer update before proof.

## Final gate table

From `nix develop 'path:.' -c ./verify.sh <log-dir>`, run twice in a fresh clone of `a30b2fb`
(`git clone --branch probe/node-vite-nub <worktree> /tmp/os-32-final-clone`; empty git status, so
`repo-clean` passed without `VERIFY_ALLOW_DIRTY`; clean build state; host state not reset) on
2026-11-08: `evidence/2026-11-08/fix2/final/run1.log` and `run2.log`, each `exit 0`, 20 steps.

| Gate | Result | verify.sh steps |
| 1 toolchain, install, peers, identity | pass | toolchain, repo-clean, clean, install-frozen, peers-check, identity |
| 2 `vpx` runner, plain Node production | pass | api-runner, cli-runner, api-artifact |
| 3 Postgres, API, CLI, Kit in Chromium | pass (incl. ADR-0014 query policy: freshness, poll, abort, one retry for 502/503/504 and transport failures, none for 400 or SSR; the hidden/offline poll pause is Query's default and not tested) | tasks-ci (portable), api-runtime, cli-runtime, web-browser, db-generate-no-change |
| 4 TS7/TS6, diagnostics, Oxc, architecture | pass; two accepted `--tsgo` gaps (tripwired); architecture on fixtures only; `--tsgo-experimental-api` trial reported, not gating (Q36) | tasks-ci (typecheck, static, test, web:check), web-diagnostics, web-diagnostics-trial |
| 5 Vite Task graph and cache | pass; Kit whole-environment fingerprint accepted (local cache only) | task-cache |
| 6 CLI artifact outside the repo | pass | tasks-ci (@probe/cli#build), cli-artifact |
| – | sources and repository status unchanged by the checks | sources-restored, repo-status-unchanged |

Resolved by owner decision Q37: `vp run` provisions the pinned pnpm (same version, hash-checked)
into Vite+'s data directory and puts it first on every task PATH; this is Vite+'s intended model
(`evidence/2026-11-08/fix2/pm-integrity.log`).

Authoritative catalog: `pnpm-workspace.yaml` (last changed in `929567d`, sha256
`c970f8e7…124f`). Lockfile: `pnpm-lock.yaml` from this fix commit (apps/api workspace
packages moved to devDependencies; no resolution change), sha256 in RESULTS; both verify runs
check the frozen install leaves it byte-identical.

## Desktop packaging (issue #35)

Stage `package`, 2026-11-13, source `296f704` and `8ba783a` (identical derivations). Details and
logs: [RESULTS](evidence/RESULTS.md#desktop-packaging-issue-35-stage-package--2026-11-13),
`evidence/2026-11-desktop/package/`.

`flake.nix` outputs for `x86_64-linux` and `aarch64-darwin`:
- `packages.<system>.os` (also `default`): `fetchPnpmDeps` (`fetcherVersion = 5`,
  `pnpmWorkspaces = ["@probe/cli..."]`, hash-locked) plus `pnpmConfigHook` (offline frozen
  install), then `crust build` in `apps/cli`. On Linux, `autoPatchelf` patches Crust's embedded
  Bun first. Output: `bin/os` (Nix Node 26.13 on the bundle), `lib/os` (the `.crust/root`
  release package) and the generated skills in `share/os/skills` (`lib/os/skills` links there).
- `apps.<system>.os`: `bin/os` of that package.
- `devShells.<system>.default`: the #32 toolchain shell (Linux derivation unchanged).
- `checks.<system>`: `os` (the build), `os-smoke` (`tooling/package-smoke.sh`; in the Nix sandbox
  on Linux only: the darwin builds here are unsandboxed) and `os-closure` (no build tool in the
  runtime closure).

| Requirement | x86_64-linux | aarch64-darwin |
| --- | --- | --- |
| Exact pins (source, Nixpkgs, Node, pnpm, catalog/lockfile, FOD hash) | pass | pass |
| Locked pnpm helper read, not guessed | pass | same helper |
| Separate hash-locked dependency fetch | pass (re-fetch matched) | pass (same hash) |
| Build without network, ambient node_modules, global CLIs, HOME config or task cache | pass (sandbox; node_modules red/green) | accepted limit (Q50): with `sandbox = true` (Tart VM, fix pass) the build stops in pnpm 12.9.0's `.bin/crust` shim; builds are unsandboxed and reach the network until Nixpkgs ships pnpm ≥ 12.19 (pnpm/pnpm#17750), then recheck |
| Native assets and install scripts | pass (no install scripts; Bun ELF patched, red without) | pass (no install scripts; Bun Mach-O runs unmodified) |
| `packages.os`: CLI, skills in `share/os/skills`, Node closure | pass | pass |
| `apps.os` runs the packaged CLI | pass | pass |
| `devShells.default` | pass | pass (builds) |
| `checks.<system>` packaging fixtures | pass | pass |
| Runs from an empty dir with `env -i`, no pnpm or network | pass (also `unshare -rn`) | pass |
| Skills match the packaged CLI; linking stays opt-in | pass (stale-skill red) | pass |
| Runtime closure free of build tools | pass (Node's own -dev/lief/gtest refs noted) | pass (same note) |
| Repeated clean builds | identical NAR twice (`296f704`; again at the final code commit `f7c5494`) | identical NAR twice (same) |
| Home Manager module, lifecycle | later stages | later stages |

| Platform | Host | Nix | Package output | Closure |
| --- | --- | --- | --- | --- |
| x86_64-linux | NixOS, Linux 6.18.36 | 2.35.6, sandbox on | `6qcpchz0…-os-0.0.0`, NAR `sha256-ZeI1…hFA=` | 214.5 MiB |
| aarch64-darwin | macOS 14.7.1 (23H222), Apple silicon | 2.35.6, sandbox off, user not trusted | `q6419rby…-os-0.0.0`, NAR `sha256-s9DG…2yA=` | 193.2 MiB |

The package installs the #32 CLI as `os`; its Crust name and skill are still `stack-probe`.
pnpm 12.9.0 at the locked Nixpkgs is a native (Rust) binary. The dependency fetch puts Nixpkgs'
`pnpm.nodejs-slim` 24.21.0 on PATH (its store-index fixup script runs on it); `crust build` and
the packaged CLI run on Node 26.13.0 (`fix/linux/pins.log`). The package stage's "pnpm runs on
Node 24" read that passthru attribute as pnpm's runtime.

## Sync runtime entry (issue #35)

Stage `sync-run`, 2026-11-13, source `8077e55`. Details and logs:
[RESULTS](evidence/RESULTS.md#sync-runtime-entry-issue-35-stage-sync-run--2026-11-13),
`evidence/2026-11-desktop/sync-run/`.

`os sync run --config <file>` runs the replica in the foreground around the Sync prototype's own
`capture()`/`recover()` (vendored from `prototype/sync-safety` `2d628bb` in
`apps/cli/sync-prototype/`, main guard plus exports in `lifecycle.mjs`). It takes a `node:sqlite`
exclusive lock on the state directory (and, while binding, a bind lock under HOME: fix pass), checks the
stored root identity (realpath, device, inode) and the root/state markers, never enrolls, keeps
capturing offline, reconnects with bounded backoff, submits only when the API reports the same
release, and exits 130 on SIGINT/SIGTERM after the current tick. It exits explicitly once its last
status is written and its locks are closed, so an aborted reachability probe no longer holds the exit
(Q49, final pass); a blocked hub submission still holds it until the stop deadline (Q45).
`sync status` prints JSON with separate lifecycle, service, connection, release, pending, conflict and
remote-head fields, each marked fresh, stale, recorded or unavailable. Refusals (settings, secret
file, enrollment, lost or newer state, root identity, overlap, duplicate writer) exit 78 (fix pass). `sync up`/`down` call
`systemctl --user start/stop` or `launchctl bootstrap/bootout gui/<uid>` for the configured service
and fail with an actionable error when the service or session is missing. The settings file format
(`os-sync-settings/provisional-1`) is provisional. Run the cases with
`node apps/cli/test/sync/sync-cases.mjs` (`OS_CLI=<out>/bin/os` for the package; `--hub` on Linux
inside `apps/cli/test/sync/with-sync-hub.sh`).

| Requirement | x86_64-linux | aarch64-darwin |
| --- | --- | --- |
| Lock and root identity before recovery and capture | pass (identity includes the device number: Q43) | pass (same) |
| Two foreground runs on one root | pass | pass |
| Two runs first-binding one root to two states, or A and A/sub, at the same moment | pass after the fix pass (bind lock under HOME; 300 + 300 iterations; red before) | pass (same) |
| Same root through a symlink | pass | pass |
| Same root in a different letter case | not applicable (case-sensitive: a missing path, refused) | pass |
| Overlapping roots (both directions) | pass | pass |
| Same state, different root | pass | pass |
| Missing root, missing state or replaced root after binding: refuse, no re-enrollment | pass | pass |
| Competitor fails without touching the incumbent | pass | pass |
| SIGTERM offline with pending work: bounded exit, work preserved | pass | pass |
| SIGTERM offline with conflicted work | pass (real prototype hub) | accepted limit: Linux only (no hub on the Mac) |
| SIGKILL during a local write, restart recovers per the prototype | pass | pass |
| Hub unreachable at start, reachable later, no process exit | pass (real prototype hub) | accepted limit: Linux only (Tart stage: API outage pass) |
| Mismatched CLI/API release: no remote mutation, files editable, reason reported | pass (real prototype hub) | accepted limit: Linux only (Tart stage: reason and editable files pass) |
| Older build refuses newer local state, nothing changed | pass (newer state is a fixture) | pass (same) |
| `status` separates lifecycle, connection, release, pending, conflicts, stale/unavailable | pass | pass |
| `up`/`down`: absent service or session is an actionable error; foreground untouched | partial: error paths only | partial: absent plist only |
| `up`/`down` against a real user manager | later stage (NixOS VM) | later stage (Tart) |
| Help and skill generation start no replica and take no lock | pass | pass |
| Settings validated in CLI code; secret-file reference; secret bytes kept out | pass | pass |
| Enrollment | test-only fixture; open ADR-0004 condition | same |

| Platform | Host | Node | Package |
| --- | --- | --- | --- |
| x86_64-linux | NixOS, Linux 6.18.36; Podman 6.1.4 scratch hub (PostgreSQL 18.4) | 26.13.0 | `bqllcgm0…-os-0.0.0` |
| aarch64-darwin | macOS 14.7.1 (23H222) host, APFS case-insensitive; no hub | 26.13.0 | `ba67iyl1…-os-0.0.0` |

This stage left a first-bind race open (the lock was per state); the fix pass closed it with a
bind lock under HOME (per HOME, not per user: runs with different HOME values do not exclude each other). The one-writer strategy, which is the probe's own design, is stated in
[RESULTS](evidence/RESULTS.md#one-writer-strategy-the-probes-design).

## Home Manager module and Linux lifecycle (issue #35)

Stage `hm-linux`, 2026-11-13, source `a78f8b1` (Linux) and `a834a6f` (Mac host; same `nix/` files).
Details and logs:
[RESULTS](evidence/RESULTS.md#home-manager-module-and-linux-supervised-lifecycle-issue-35-stage-hm-linux--2026-11-13),
`evidence/2026-11-desktop/hm-linux/`.

`homeManagerModules.default` (`nix/home-manager.nix`), under `programs.os`: `enable` installs
`package` (default: this flake's `os`); `settings` is written as JSON to `~/.config/os/sync.json`
and validated by `os`, not by Nix (provisional format); Nix paths and store references in settings
are refused, so secrets stay runtime file references; `sync.enable` adds the systemd user service
`os-sync.service` (Linux) or the gui-domain LaunchAgent `dev.os.sync` (macOS), both running the same
package's `os sync run --config <generated file>`. Put shared values in one module (`mkDefault` where
a host may differ) and host values in the host's configuration. Linux: `Restart=on-failure`,
`RestartSec=5`, 5 starts per 300 s, `SuccessExitStatus=130`, `KillMode=mixed`, `TimeoutStopSec=10`,
`RestartPreventExitStatus=78` (fix pass), user journal. macOS: `KeepAlive`, `ThrottleInterval=10`,
`ExitTimeOut=10`, user-private `~/Library/Logs/os/sync.log` and the owner-accepted copytruncate
retention agent (1 MiB, every 600 s; lines written between the copy and the truncate are lost). Checks: `checks.<system>.home-manager-fixtures` (both systems) and
`checks.x86_64-linux.linux-vm` (NixOS VM with KVM; ~4 min).

| Requirement | x86_64-linux | aarch64-darwin |
| --- | --- | --- |
| Module evaluates; CLI-only, Sync on/off, host override, secret reference | pass | pass (evaluated on Linux and on the Mac; built on the Mac) |
| Generated settings reach `os` validation; no Nix schema | pass | pass |
| Secret bytes absent from store, derivations and logs | pass (fixtures; VM journal and VM store writes) | pass (fixtures) |
| Rendered unit / plist contents | pass | pass (plist); launchd behavior in the Tart stage |
| Install/activation, absent service, repeated up/down | pass (VM) | Tart stage |
| Same- and changed-generation activation | pass (VM) | Tart stage |
| Persistent disablement keeps Atlas and state | pass (VM) | Tart stage |
| Crash restart throttled, no tight loop | pass (VM; red without `RestartSec` / `StartLimit*`); refusals exit 78 and are not restarted (fix pass) | Tart stage |
| Stop during an in-flight hub submission | forced kill at the 10 s deadline plus safe recovery: pass; graceful stop: fails (the prototype's submission is synchronous) | Tart stage |
| Logs bounded and redacted | pass with a finding: journald ignores per-unit rate limits for user units | copytruncate agent (accepted in the fix pass) |
| Lingering off/on, logout/login, reboot | pass (VM, one virtio ext4 disk; the device number in the root identity held there, which Linux does not guarantee: Q43) | not applicable |
| API unavailable at boot, later recovery, no boot gate | pass (VM, API process) | Tart stage |
| Network interface down / path blackholed at start, later recovery | pass (fix pass, VM, non-loopback hub address) | not run |
| Tailscale down | untested (accepted limit) | untested (accepted limit) |
| Service vs foreground writer | pass (VM) | Tart stage |
| Stop and SIGKILL with pending and conflicted work | pass (VM, real prototype hub) | Tart stage |
| Mismatch, coordinated update, old closure kept, compatible rollback, newer state refused | pass (VM; newer state is a fixture) | Tart stage |
| Sleep/wake | manual: `nix/linux-sleep-wake.sh` (not run) | Tart stage |

| Platform | Where | Versions |
| --- | --- | --- |
| x86_64-linux host | NixOS, Linux 6.18.36, KVM | Nix 2.35.6, Nixpkgs `f9a75f41`, Home Manager `b787c48e` (26.11) |
| x86_64-linux VM | NixOS test VM | kernel 6.18.60, systemd 262, Podman 6.1.4, PostgreSQL 18.4 hub, Node 26.13.0 |
| aarch64-darwin host | macOS 14.7.1 (23H222) | Nix 2.35.6, sandbox off; eval and build only |

This stage returned three items; the owner decided them (Q46, Q47) and the fix pass applied them:
refusals exit 78 and the unit sets `RestartPreventExitStatus=78`; `os sync up` clears the unit's
failure counter; the restart and stop numbers and the copytruncate retention are accepted.

## macOS lifecycle in a Tart VM (issue #35)

Stage `mac-vm`, 2026-11-13, final VM run on `0c074b5`, reboot identity check on `24b9d39`, Linux
regression on `e847c48`. Details and logs:
[RESULTS](evidence/RESULTS.md#macos-supervised-lifecycle-in-a-tart-vm-issue-35-stage-mac-vm--2026-11-13),
`evidence/2026-11-desktop/mac-vm/`.

A throwaway Tart VM on the owner's Mac got Nix 2.35.6, built the package and Home Manager
generations (`nix/darwin-vm.nix`), and `nix/darwin-vm.mjs` drove the real `gui/501` launchd over
ssh. `mac-run.sh`, `mac-reboot-identity.sh` and `mac-cleanup.sh` run on the Mac host. The VM and
image are deleted. This stage changed `sync down` on macOS to wait until launchd drops the agent
(at most 15 s) and `sync up` to refuse while a teardown is in progress (red at `874612c`).

| Requirement | aarch64-darwin (Tart VM, launchd) |
| Activation installs the agent in `gui/<uid>` | pass |
| Absent agent: `up` is an actionable error, nothing starts | pass |
| `down` unloads, waits for exit, KeepAlive does not respawn | pass (red before the fix: returned with the agent still listed) |
| `up` bootstraps; repeated up/down | pass |
| `up` during a teardown | pass: refused (red: reported "loaded", then nothing ran) |
| Same-generation activation | pass (untouched when running; loaded again after `down`) |
| Changed-generation activation | pass with a normal stop (23–35 ms); accepted limit when the stop exceeds 1 s (Home Manager's `bootout`, `sleep 1`, `bootstrap` on macOS < 26: activation fails, Sync left unloaded; Q47, upstream draft in `fix/`) |
| Persistent disablement keeps Atlas and state | pass |
| Crash restart throttling | accepted limit (Q46): 10 s apart, launchd never stops; each retry adds one short log line, bounded by the log retention |
| Logs user-private, redacted, bounded | pass (copytruncate retention accepted, Q47; loss window documented) |
| Logout / login | pass (graceful stop; auto-login restarts it in ~7 s) |
| Before login | pass (nothing runs; `up` refuses) |
| Reboot with a working replica | fails: the APFS device number changed on each of three boots, so the stored root identity no longer matches and the replica refuses (safely, nothing written); returned as a Sync specification condition (Q43) |
| Screen lock | pass (keeps running) |
| Sleep/wake | manual: `nix/darwin-sleep-wake.sh` (not run) |
| API unavailable at start, later recovery, no crash loop | pass |
| Service vs foreground writer, incl. different letter case | pass |
| Stop and SIGKILL with pending work | pass (outbox and working file unchanged) |
| Stop and SIGKILL with conflicted work | accepted limit: Linux only (the VM cannot run the prototype hub's container); Linux VM pass |
| Mismatched release: reason reported, files editable | pass; "no remote mutation": accepted limit, Linux only (Linux VM pass) |
| Coordinated update, old closure kept, compatible rollback | pass |
| Newer local state refused, nothing changed | pass (retried every 10 s: accepted, Q46) |
| Secret bytes absent from logs, settings, state, plists and generation closures | pass |
| Linux after the `down`/`up` change | pass (checks, sync cases with hub, NixOS VM test) |

| Platform | Where | Versions |
| Mac host | macOS 14.7.1 (23H222), Apple M1 Max | Nix 2.35.6, Tart 2.30.0 (Nixpkgs `b6018f87`); scratch, Nix and Tart only |
| Tart VM | `macos-sonoma-base@sha256:e2ebdfc4…`, macOS 14.8.7 (23J520), APFS case-insensitive | Nix 2.35.6 (official installer), Nixpkgs `f9a75f41`, Home Manager `b787c48e`, Node 26.13.0, package `knmf488b…-os-0.0.0` |
| x86_64-linux | NixOS, Linux 6.18.36 | package `zj04biwv…-os-0.0.0`; NixOS VM test rerun |

The final pass reran every phase of `nix/darwin-vm.mjs` on the final code commit `a626594` in a new
Tart VM from the same image, with the final package `1idr9z95…`
(`evidence/2026-11-desktop/final/darwin-tart/`). Refusals exit `78: EX_CONFIG` under launchd, and the
agent takes the bind lock under HOME. A stop during a hung reachability probe takes 0.21 s (Q49). In
that VM the device number stayed the same across three reboots and the replica ran after each, so
the reboot result depends on the boot (row 20 of the final table).

This stage returned four items; the owner decided them in the fix pass: no device number in
anything Sync stores (Q43, a Sync specification condition; the prototype's own `dev:ino` records are
affected too); Home Manager's 1 s window on macOS < 26 and launchd's unlimited retries are accepted
(Q46, Q47); the log retention is accepted (Q47).

## Issue #35: requirement by requirement (final pass, 2026-11-14)

Final code commit `a626594`. Logs are under `evidence/2026-11-desktop/`; details are in
[RESULTS](evidence/RESULTS.md#final-pass-owner-decisions-q49q51-and-the-fix-pass-review-issue-35--2026-11-14).
Status values:

- **pass**
- **fails**: returned to the owner unless noted
- **accepted limit**: owner-accepted
- **manual**: the owner runs it; not run here

L = x86_64-linux (Linux host and NixOS test VM). M = aarch64-darwin (Mac host, unsandboxed builds
and portable cases, plus one Tart VM with launchd).

| # | Requirement | L | M | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Exact pins: source, Nixpkgs, Home Manager, Node, pnpm, lockfile, FOD hash | pass | pass | `final/{linux,darwin}/pins.log`, `final/darwin-tart/build.log`; `fix/linux/pins.log` (pnpm 12.9.0 is a native binary; the dependency fetch runs Nixpkgs' Node 24.21.0, the build and the CLI Node 26.13.0) |
| 2 | Same catalog, lockfile and build scripts; locked pnpm helper read | pass | pass | `package/linux/helper-source.log` |
| 3 | `packages`, `apps`, `devShells`, `homeManagerModules`, `checks` outputs | pass | pass | `final/linux/flake-check.log` (`--all-systems`), `final/darwin/flake-check.log` |
| 4 | Module evaluated: CLI-only, Sync on/off, host override, secret reference | pass | pass | `final/linux/checks-rebuild.log` (28 PASS), `final/darwin/checks-rebuild.log` (30 PASS) |
| 5 | Package builds and runs outside the checkout and dev shell | pass | pass | `final/*/checks-rebuild.log` (`os-smoke`: no checkout, empty HOME; no network on Linux only); the final sync cases run the package |
| 6 | Separate hash-locked fetch, then a network-isolated build | pass | **accepted limit** (Q50): builds are unsandboxed and reach the network. With `sandbox = true` the build stops in pnpm 12.9.0's `.bin` shim. Crust 0.5.6's update check has no switch. Recheck when Nixpkgs ships pnpm ≥ 12.19 (pnpm/pnpm#17750) | `fix/linux/net-canary.log`; `fix/darwin-tart/{package,shim}.log`; `fix/darwin/net-canary.log`; `final/darwin/package-rebuild.log`; `final/linux/crust-update-check.log` |
| 7 | Native assets and install scripts accounted for | pass | pass | `package/*/build-tree.log` |
| 8 | Repeated clean builds compared | pass | pass | `final/{linux,darwin}/package-rebuild.log` (`--rebuild` last, NAR reproduced) |
| 9 | Settings reach validation with no second schema; provisional format isolated | pass (the CLI's provisional schema; no Core/Module loader yet) | pass (same) | `final/*/checks-rebuild.log` |
| 10 | Secret bytes out of derivations, store, logs | pass (VM journal, state and store scans; the fixture scan covers evaluation only) | pass | `final/linux/vm.log` (logs subtest), `fix/linux/secret-scan.log`, `final/darwin-tart/secret-scan.log` |
| 11 | Skills match the CLI; linking opt-in | pass | pass | `final/*/checks-rebuild.log` (`os-smoke`); red: `package/linux/red-smoke-stale-skill.log` |
| 12 | Install/activation, absent service, same/changed generation, disablement | pass | pass. A changed generation whose old instance needs more than 1 s to stop is an accepted limit: Home Manager on macOS < 26 fails the activation and leaves the agent unloaded, reproduced with a trivial agent | `final/linux/vm.log`; `final/darwin-tart/{main,hm-repro}.log`; `fix/upstream-home-manager-draft.md` (not posted) |
| 13 | Repeated up/down idempotent | pass (7 cycles in 4.47 s; red without the counter reset) | pass (`down` waits until launchd drops the agent; `up` refuses during a teardown) | `final/linux/vm.log`, `fix/linux/red-vm-up-no-reset-failed.log`; `final/darwin-tart/main.log` |
| 14 | Restart throttling; refusals not restarted | pass: 5 s, 5 starts per 300 s (gaps 5.31–5.46 s); a refusal exits 78 with `NRestarts=0` (red without `RestartPreventExitStatus`). Q46 consequence: a refusal is final until the next `os sync up`, activation or login, so a root missing at login (a late mount) is not retried | accepted limit (Q46): launchd retries a refusal about every 10 s (`78: EX_CONFIG`, gaps 10.12–10.28 s), one log line each | `final/linux/vm.log`, `fix/linux/red-vm-no-restart-prevent.log`; `final/darwin-tart/main.log` |
| 15 | Bounded, redacted logs | pass (journald system policy; per-unit limits are ignored for user units) | pass (copytruncate retention accepted; the loss window is documented) | `final/linux/vm.log`; `final/darwin-tart/{main,secret-scan}.log` |
| 16 | Lingering off/on without changing the owner's setting | pass (VM) | — | `final/linux/vm.log` |
| 17 | macOS: `down` unloads, no KeepAlive respawn; `up` bootstraps | — | pass | `final/darwin-tart/main.log`; red: `mac-vm/darwin/red-down-no-wait.log` |
| 18 | Login/logout, screen lock | pass (login/logout) | pass | `final/linux/vm.log`; `final/darwin-tart/{logout,main}.log` |
| 19 | Sleep/wake | manual: `nix/linux-sleep-wake.sh` | manual: `nix/darwin-sleep-wake.sh` | not run |
| 20 | Reboot with a working replica | pass on one virtio ext4 disk; device numbers are not guaranteed stable on Linux either (Q43) | **fails** (Q43, a Sync specification condition). The outcome depends on the boot: the mac-vm stage's VM got a new device number on 3 of 3 boots and the replica refused; this pass's VM kept it on 3 of 3 and the replica ran | `final/linux/vm.log`; `mac-vm/darwin/identity-after-reboot.log`; `final/darwin-tart/{reboot-autologin,identity-after-reboot,reboot-login-again}.log` |
| 21 | API unavailable at start, later recovery, no boot gate, no crash loop | pass | pass | `final/linux/vm.log`; `final/darwin-tart/{main,reboot-autologin}.log` |
| 22 | Network unavailable at start (non-loopback hub; link down, then blackholed), probe timeout, recovery | pass | not run for interface loss; with an unroutable hub address the agent reports probe timeouts on its first run | `final/linux/vm.log` network subtest; `final/darwin-tart/stop-probe.log` |
| 23 | Stop during an in-flight reachability probe | pass (Q49): 0.25 s, exit 130. Red without the explicit exit: 10.30 s, SIGKILL | pass (Q49): SIGTERM exit 0.03 s with code 130; `down` 0.21 s. Red: 10.57 s and 10.23 s | `final/linux/{vm,red-vm-no-explicit-exit}.log`; `final/darwin-tart/{stop-probe,red-stop-probe}.log` |
| 24 | Tailscale down | accepted limit: untested | accepted limit: untested | — |
| 25 | Status separates lifecycle, connection, release, pending, conflicts, stale/unavailable | pass | pass | final sync cases |
| 26 | One writer: service vs foreground, two foreground, aliases, overlapping roots | pass | pass (upper-case alias included; refusals exit 78) | `final/linux/vm.log`; final sync cases; `final/darwin-tart/main.log` |
| 27 | One writer at first bind (two states on one root; A and A/sub); the bind lock is per HOME, not per user | pass (600/600; red before) | pass (600/600 on the host and in the VM; the agent takes the lock under launchd) | `fix/linux/red-bind-race-prefix.log`; `final/{linux,darwin,darwin-tart}/bind-race-package.log`; `final/darwin-tart/main.log` |
| 28 | Overlapping generation restarts | pass (the old instance stops before the new one starts) | pass: never two writers; the activation fails if the stop exceeds 1 s (accepted limit, row 12) | `final/linux/vm.log`; `final/darwin-tart/main.log` |
| 29 | Duplicates fail without touching the incumbent; a missing root or state never re-enrolls | pass | pass | final sync cases (identity halves red-proven: `fix/linux/red-mutant-*.log`) |
| 30 | Stop offline with pending work; kill during local work, restart | pass | pass | `final/linux/vm.log`; final sync cases; `final/darwin-tart/main.log` |
| 31 | Stop and kill with conflicted work | pass | accepted limit: Linux only (no hub container in the VM) | `final/linux/{vm,sync-cases-package}.log` |
| 32 | Stop during an in-flight hub submission | forced kill at the deadline (10.27 s) plus safe recovery: pass. Graceful stop: **fails** (production requirement: an abortable submission, Q45) | not run (no hub) | `final/linux/vm.log` `stop-timeout`, `after-timeout-kill` |
| 33 | Mismatched release: reason, editable files, no remote mutation | pass (hub unchanged while an outbox entry is pending) | pass for the reason and the files; no remote mutation: accepted limit, Linux only | `final/linux/vm.log` `mismatch`; `final/linux/sync-cases-package.log`; `final/darwin-tart/main.log` |
| 34 | Coordinated update with pending work, old closure kept, compatible rollback | pass: the paused submission is accepted after the update (hub `5\|5\|0` → `6\|6\|0`). A rollback with a conflict present leaves the conflict, working file, outbox, tree and hub unchanged | pass with pending work (no submission: no hub) | `final/linux/vm.log` `update`, `generations`, `rollback`; `final/darwin-tart/main.log` |
| 35 | Older build refuses newer state, nothing changed | pass (exit 78, no restart) | pass (exit 78; retried about every 10 s: accepted limit, Q46) | `final/linux/vm.log`; `final/darwin-tart/main.log` |
| 36 | Linked probe commit | manual: the branch is not pushed | | — |

**Measured at:** both columns at the final code commit `a626594`. The Linux red run of row 23 is a
mutant of `f7c5494`, which has the same derivations. Some cells cite an older stage, but they rest on
inputs this pass did not change:

- rows 2 and 7: the package stage, `296f704`. The lockfile, the dependency hash and the pnpm helper
  are unchanged.
- row 1's pnpm runtime facts, row 6's sandbox failure, row 10's fixture scan: the fix pass,
  `3c6d51c`. Same pnpm and module.
- row 20 (M), mac-vm stage boots: `24b9d39`.
- every red run: the commit named in its log.

**One-writer strategy** (the probe's own design; the prototype selected none): a state lock, a bind
lock under HOME and a stored binding. It is stated in
[RESULTS](evidence/RESULTS.md#one-writer-strategy-the-probes-design).

**Returned to the owner:**

1. Graceful stop during an in-flight hub submission (row 32): fails. It is a production
   requirement (Q45): the submission must be abortable.
2. Root identity across reboots (row 20, Q43): a Sync specification condition. New observation: on
   macOS the device number is sometimes stable and sometimes not, from boot to boot.
3. macOS network-interface loss (row 22, M): not run.
4. The Home Manager upstream draft (`fix/upstream-home-manager-draft.md`): now with real
   reproduction output; post it or drop it.
5. Branch push for a linkable commit (row 36).

**Accepted limits:**

- row 6 (M), Q50: recheck when Nixpkgs ships pnpm ≥ 12.19; check Crust's update-check switch when
  Crust is upgraded.
- rows 12 and 28 (M) and the copytruncate loss window (Q47).
- rows 14 and 35 (M), Q46.
- row 24.
- rows 31 and 33 (M), Q48d.

**Manual:** row 19 (scripts written, not run) and row 36.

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
