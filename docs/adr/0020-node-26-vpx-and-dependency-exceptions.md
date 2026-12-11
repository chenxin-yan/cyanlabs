---
status: accepted
---

# Node 26, the Vite+ `vpx` runner and a narrow Vite peer exception

Refresh the [ADR-0012](0012-runtime-and-development-tooling.md) toolchain against the November 2026 releases (Vite+ 1.5, Vitest 5.1, Effect 4.1, SvelteKit 3.1, Crust 0.5). Decided while upgrading the [Node and Vite+ stack probe](https://github.com/chenxin-yan/cyanlabs/issues/32). The [repository contract](../../README.md#development-and-release-contract) remains the single detailed specification.

> **Update, 6 Dec 2026:** the [pin refresh](https://github.com/chenxin-yan/cyanlabs/issues/41) moved to Vite+ 1.9, Vitest 5.1.2, Effect 4.2, SvelteKit 3.5 and Crust 0.7. The Vite peer exception below is **removed**: Vite+ now versions its core after Vite's major (8.4.0), so strict peer checks pass with no rule. The other decisions stand.

## Decisions

- **Node 26.** It became Active LTS on 28 Oct 2026, and Node 24 is now in maintenance. Every selected package accepts it. Nix supplies `nodejs_26` and, explicitly, `pnpm_12`.
- **Dev runner: Vite+'s bundled `vpx`, replacing `@nubjs/runner`.** Vite+ is already selected, so `vpx` adds no dependency.
  - Probe observations: it source-maps stack traces without extra flags and runs as a single process, so stop signals reach the app.
  - `nubr` did not forward SIGTERM and left an orphaned child.
  - Since Vite+ 1.5, `node --import vite-plus/register` runs the same loader for tools that start Node themselves, which was Nub's remaining advantage.
- **Vite peer checks: a narrow, temporary exception.** (Removed 6 Dec 2026, see the update above.)
  - Vite+ requires the `vite` name to alias `@voidzero-dev/vite-plus-core`. That package is versioned like Vite+ (1.x), not like the Vite it bundles (8.x), so pnpm's strict peer check rejects every consumer of Vite 8.
  - Upstream's [migrator](https://github.com/voidzero-dev/vite-plus/blob/v1.4.0/docs/guide/migrate-rules.md) disables Vite/Vitest peer checking entirely with `allowAny`.
  - We instead allow the exact core version only for each named consumer that fails solely because of the alias. A consumer that needs a different Vite major still fails.
  - Remove the exception when [vite-plus#2806](https://github.com/voidzero-dev/vite-plus/issues/2806) versions the core to Vite's major. Update the entries with every Vite+ bump.
- **Package manager: Vite+'s model.** `vp run` provisions the pnpm named in `packageManager` (pinned with its integrity hash) and puts it first on task PATH. Direct commands use the Nix pnpm of the same version, enforced by `pmOnFail: error`. Offline Nix builds call `vp build`/`vp pack` directly.
- **CLI build: `crust build` with Crust's embedded Bun.**
  - No Bun is added to the toolchain; the builder ships its own.
  - That binary is a generic dynamically linked Linux executable. It runs on hosts with nix-ld, and a Nix derivation must patch it (`autoPatchelfHook`), which is owned by [Nix desktop packaging verification](https://github.com/chenxin-yan/cyanlabs/issues/35).

## One copy per process

Vite+'s core has an optional TypeScript peer. While `apps/web` keeps the TS6 companion for Svelte tooling, pnpm installs one core and one Vitest per TypeScript context. `apps/web` therefore declares `vite-plus` itself, so Vite+, Kit and the Svelte plugin load the same core in web processes.

The identity gate requires:

- one Effect copy on disk;
- exactly one Effect, Vitest and core copy in every process.

The disk duplicates disappear when the TS6 companion is removed.

## Prerelease exceptions

SvelteKit 3 and adapter-node 6 have been stable since 1 Oct 2026, Effect 4 since 1 Oct 2026, and Vite+ since 28 Sep 2026. **Only Drizzle remains a prerelease exception:** its native Effect driver exists only on the 1.0 release-candidate line. Pin tagged RCs, never snapshot builds.

Effect 4's `http`, `http-api` and `sql` modules are still marked unstable and may change in minor releases; so are `reactivity` ([ADR-0024](0024-live-views-through-change-hints.md)), `rpc`, `eventlog` and `ui`. Alchemy, a second prerelease, is accepted for the `infra/` workspace only ([ADR-0023](0023-raspberry-pi-server-and-alchemy.md)). The weekly upgrade review treats Effect minor versions as potentially breaking. Their paths moved out of `effect/unstable/*` at 4.0 (`effect/http`, `effect/http-api`, `effect/sql`).

## Unchanged

- TypeScript 7 remains the checker, together with the temporary TS6 companion. svelte-check and `svelte-kit sync` still need the TS6 compiler API ([language-tools#3063](https://github.com/sveltejs/language-tools/issues/3063) is open).
- One Effect copy, exact pins, frozen installs and the weekly grouped review all stay.

The [stack probe](https://github.com/chenxin-yan/cyanlabs/tree/probe/node-vite-nub/prototypes/node-vite-nub) (branch `probe/node-vite-nub`, evidence `2026-11-08/`) passes gate 1 with these settings: strict fresh install, frozen reinstall, peer check, the negative peer test and per-process identity. Gates 2–6 (runner behavior, fixtures, diagnostics, task caching, artifacts) remain with [the stack verification task](https://github.com/chenxin-yan/cyanlabs/issues/32). The refreshed pins pass all six gates (evidence `2026-12-06/`).
