# Node / Vite+ probe — issue #32

**Status (2026-11-08, final cleanup pass): gates 1–6 pass. No owner decision is pending: the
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
- `checks.<system>`: `os` (the build), `os-smoke` (`tooling/package-smoke.sh` in the sandbox)
  and `os-closure` (no build tool in the runtime closure).

| Requirement | x86_64-linux | aarch64-darwin |
| --- | --- | --- |
| Exact pins (source, Nixpkgs, Node, pnpm, catalog/lockfile, FOD hash) | pass | pass |
| Locked pnpm helper read, not guessed | pass | same helper |
| Separate hash-locked dependency fetch | pass (re-fetch matched) | pass (same hash) |
| Build without network, ambient node_modules, global CLIs, HOME config or task cache | pass (sandbox; node_modules red/green) | partial: same recipe, but the host sandbox is off; returned to owner |
| Native assets and install scripts | pass (no install scripts; Bun ELF patched, red without) | pass (no install scripts; Bun Mach-O runs unmodified) |
| `packages.os`: CLI, skills in `share/os/skills`, Node closure | pass | pass |
| `apps.os` runs the packaged CLI | pass | pass |
| `devShells.default` | pass | pass (builds) |
| `checks.<system>` packaging fixtures | pass | pass |
| Runs from an empty dir with `env -i`, no pnpm or network | pass (also `unshare -rn`) | pass |
| Skills match the packaged CLI; linking stays opt-in | pass (stale-skill red) | pass |
| Runtime closure free of build tools | pass (Node's own -dev/lief/gtest refs noted) | pass (same note) |
| Repeated clean builds | identical NAR twice | identical NAR twice |
| Home Manager module, lifecycle | later stages | later stages |

| Platform | Host | Nix | Package output | Closure |
| --- | --- | --- | --- | --- |
| x86_64-linux | NixOS, Linux 6.18.36 | 2.35.6, sandbox on | `6qcpchz0…-os-0.0.0`, NAR `sha256-ZeI1…hFA=` | 214.5 MiB |
| aarch64-darwin | macOS 14.7.1 (23H222), Apple silicon | 2.35.6, sandbox off, user not trusted | `q6419rby…-os-0.0.0`, NAR `sha256-s9DG…2yA=` | 193.2 MiB |

The package installs the #32 CLI as `os`; its Crust name and skill are still `stack-probe`.

## Sync runtime entry (issue #35)

Stage `sync-run`, 2026-11-13, source `8077e55`. Details and logs:
[RESULTS](evidence/RESULTS.md#sync-runtime-entry-issue-35-stage-sync-run--2026-11-13),
`evidence/2026-11-desktop/sync-run/`.

`os sync run --config <file>` runs the replica in the foreground around the Sync prototype's own
`capture()`/`recover()` (vendored from `prototype/sync-safety` `2d628bb` in
`apps/cli/sync-prototype/`, main guard plus exports in `lifecycle.mjs`). It takes a `node:sqlite`
exclusive lock on the state directory, checks the stored root identity (realpath, device, inode) and
the root/state markers, never enrolls, keeps capturing offline, reconnects with bounded backoff, submits
only when the API reports the same release, and exits 130 on SIGINT/SIGTERM after the current tick.
`sync status` prints JSON with separate lifecycle, service, connection, release, pending, conflict and
remote-head fields, each marked fresh, stale, recorded or unavailable. `sync up`/`down` call
`systemctl --user start/stop` or `launchctl bootstrap/bootout gui/<uid>` for the configured service
and fail with an actionable error when the service or session is missing. The settings file format
(`os-sync-settings/provisional-1`) is provisional. Run the cases with
`node apps/cli/test/sync/sync-cases.mjs` (`OS_CLI=<out>/bin/os` for the package; `--hub` on Linux
inside `apps/cli/test/sync/with-sync-hub.sh`).

| Requirement | x86_64-linux | aarch64-darwin |
| --- | --- | --- |
| Lock and root identity before recovery and capture | pass | pass |
| Two foreground runs on one root | pass | pass |
| Same root through a symlink | pass | pass |
| Same root in a different letter case | not applicable (case-sensitive: a missing path, refused) | pass |
| Overlapping roots (both directions) | pass | pass |
| Same state, different root | pass | pass |
| Missing root, missing state or replaced root after binding: refuse, no re-enrollment | pass | pass |
| Competitor fails without touching the incumbent | pass | pass |
| SIGTERM offline with pending work: bounded exit, work preserved | pass | pass |
| SIGTERM offline with conflicted work | pass (real prototype hub) | not run (no hub on the Mac) |
| SIGKILL during a local write, restart recovers per the prototype | pass | pass |
| Hub unreachable at start, reachable later, no process exit | pass (real prototype hub) | not run |
| Mismatched CLI/API release: no remote mutation, files editable, reason reported | pass (real prototype hub) | not run |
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

Nothing from this stage is returned to the owner. Not covered: a race where two runs first-bind the
same unbound root to two different state directories at the same moment (the lock is per state).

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
user journal. macOS: `KeepAlive`, `ThrottleInterval=10`, `ExitTimeOut=10`, user-private
`~/Library/Logs/os/sync.log` and a candidate copytruncate retention agent (1 MiB, every 600 s; not
accepted by the owner). Checks: `checks.<system>.home-manager-fixtures` (both systems) and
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
| Crash restart throttled, no tight loop | pass (VM; red without `RestartSec` / `StartLimit*`) | Tart stage |
| Bounded stop | pass (VM: blocked run killed at 10.15 s, then recovered) | Tart stage |
| Logs bounded and redacted | pass with a finding: journald ignores per-unit rate limits for user units | candidate mechanism defined; returned to owner |
| Lingering off/on, logout/login, reboot | pass (VM) | not applicable |
| API unavailable at boot, later recovery, no boot gate | pass (VM, API process only) | Tart stage |
| Network interfaces / Tailscale down | not run | not run |
| Service vs foreground writer | pass (VM) | Tart stage |
| Stop and SIGKILL with pending and conflicted work | pass (VM, real prototype hub) | Tart stage |
| Mismatch, coordinated update, old closure kept, compatible rollback, newer state refused | pass (VM; newer state is a fixture) | Tart stage |
| Sleep/wake | not run (`nix/linux-sleep-wake.sh` for the owner) | Tart stage |

| Platform | Where | Versions |
| --- | --- | --- |
| x86_64-linux host | NixOS, Linux 6.18.36, KVM | Nix 2.35.6, Nixpkgs `f9a75f41`, Home Manager `b787c48e` (26.11) |
| x86_64-linux VM | NixOS test VM | kernel 6.18.60, systemd 262, Podman 6.1.4, PostgreSQL 18.4 hub, Node 26.13.0 |
| aarch64-darwin host | macOS 14.7.1 (23H222) | Nix 2.35.6, sandbox off; eval and build only |

Returned to owner: the macOS log-retention mechanism; whether refusals (bad settings, newer state)
should get a no-restart exit status (today systemd retries them 5 times); the provisional restart and
stop numbers.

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
| Changed-generation activation | pass with a normal stop (23–35 ms); returned to owner when the stop exceeds 1 s (Home Manager upstream: activation fails, Sync left unloaded) |
| Persistent disablement keeps Atlas and state | pass |
| Crash restart throttling | partial: 10 s apart, but launchd never stops retrying; returned to owner |
| Logs user-private, redacted, bounded | pass for modes and redaction; bound is the candidate retention agent (works here); acceptance returned to owner |
| Logout / login | pass (graceful stop; auto-login restarts it in ~7 s) |
| Before login | pass (nothing runs; `up` refuses) |
| Reboot | returned to owner: the APFS device number changes at each boot, so the stored root identity no longer matches and the replica refuses (safely, nothing written) |
| Screen lock | pass (keeps running) |
| Sleep/wake | not run (manual steps in RESULTS) |
| API unavailable at start, later recovery, no crash loop | pass |
| Service vs foreground writer, incl. different letter case | pass |
| Stop and SIGKILL with pending work | pass (outbox and working file unchanged) |
| Stop and SIGKILL with conflicted work | not run on macOS (no prototype hub in the VM); Linux VM pass |
| Mismatched release: reason reported, files editable | pass; "no remote mutation" not observable without the hub (Linux VM pass) |
| Coordinated update, old closure kept, compatible rollback | pass |
| Newer local state refused, nothing changed | pass (retried every 10 s) |
| Secret bytes absent from logs, settings, state, plists and generation closures | pass |
| Linux after the `down`/`up` change | pass (checks, sync cases with hub, NixOS VM test) |

| Platform | Where | Versions |
| Mac host | macOS 14.7.1 (23H222), Apple M1 Max | Nix 2.35.6, Tart 2.30.0 (Nixpkgs `b6018f87`); scratch, Nix and Tart only |
| Tart VM | `macos-sonoma-base@sha256:e2ebdfc4…`, macOS 14.8.7 (23J520), APFS case-insensitive | Nix 2.35.6 (official installer), Nixpkgs `f9a75f41`, Home Manager `b787c48e`, Node 26.13.0, package `knmf488b…-os-0.0.0` |
| x86_64-linux | NixOS, Linux 6.18.36 | package `zj04biwv…-os-0.0.0`; NixOS VM test rerun |

Returned to owner: the root identity across reboots (owner decision 4 and the prototype's
`dev:ino` records); Home Manager's 1 s restart window on macOS < 26; launchd's unlimited
restarts; acceptance of the log retention mechanism.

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
