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
