# Historical verified Bun stack baseline

The bounded acceptance checks in [Task: verify the selected Bun stack and record compatible version pins](https://github.com/chenxin-yan/os/issues/23) passed. They established a reproducible baseline for the earlier Bun selection, not a production deployment, performance target or recovery guarantee.

**Historical evidence, not the current implementation baseline:** [ADR-0012](../adr/0012-runtime-and-development-tooling.md) supersedes the runtime/package-manager/orchestrator selection with Node LTS, pnpm and Vite+. [Replacement verification](https://github.com/chenxin-yan/os/issues/32) remains open. The rest of this document describes the tested Bun bundle; do not apply its catalog/lockfile or Bun deployment instructions to the new selection. The current [TS6 companion policy](../../README.md#temporary-ts6-companion) applies the removal gates to Node.

## Authoritative pins and evidence

The disposable probe is preserved on `probe/stack-compatibility`, outside main, at commit `047fb07f6e76cc79e4abfa164dc521ea61f44d97`:

- [Exact JS dependency catalog](https://github.com/chenxin-yan/os/blob/047fb07f6e76cc79e4abfa164dc521ea61f44d97/prototypes/package.json) and [combined Bun lockfile](https://github.com/chenxin-yan/os/blob/047fb07f6e76cc79e4abfa164dc521ea61f44d97/prototypes/bun.lock). Use these together rather than copying a second version list into this document. Earlier standalone locks are historical evidence only.
- [Probe guide and scope](https://github.com/chenxin-yan/os/blob/047fb07f6e76cc79e4abfa164dc521ea61f44d97/prototypes/README.md), [complete verification command](https://github.com/chenxin-yan/os/blob/047fb07f6e76cc79e4abfa164dc521ea61f44d97/prototypes/tooling/verify.sh) and [final output](https://github.com/chenxin-yan/os/blob/047fb07f6e76cc79e4abfa164dc521ea61f44d97/prototypes/verification.log).
- Host tools: Bun 1.4.2 and Node 26.9.0. Applications ran on Bun; Node was used only for development tools. Postgres 18.4 used the digest recorded in the probe guide. Playwright used Chromium 153.0.8010.52 from Nix because the cached browser lacked a system library.

The source-exported HTTP contract/client was shared by Crust and SvelteKit/TanStack Query. The synthetic counter is diagnostic scaffolding, not a production Module or an authorization model. Do not merge the probe applications into main as an implementation skeleton.

## Verified outcomes

The final `bash tooling/verify.sh` exited **0**:

| Gate                       | Observed result                                                                                                                                                                                                                                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reproducibility and types  | Frozen install; strict TS7 application, tooling and Svelte checks; zero final Svelte errors/warnings. `skipLibCheck` retained.                                                                                                                                                                                         |
| Dependency identity        | One physical Effect copy and runtime identity across 26 installed/workspace consumers, including Alchemy and test integrations; no peer overrides.                                                                                                                                                                     |
| SQL and migrations         | Parameterized reads/writes, representative codecs and Effect Schema, rollback, repeat history, migration failure/nonzero release guard, cancellation and connection cleanup. Ordinary Postgres dump/restore preserved data and history.                                                                                |
| Web and CLI                | Shared typed API; request-specific Kit fetch; isolated SSR caches; no duplicate initial browser read; mutation/cache refresh; CLI/web shared state; payload rejection; client navigation; SIGINT/SIGTERM draining. CLI help/skill generation acquired no resources, and cancellation released them.                    |
| Runners                    | Four Bun runtime tests, two Bun tooling tests, one Node-hosted Effect/Vitest test and two production browser tests passed. Discovery stayed separate.                                                                                                                                                                  |
| Diagnostics and boundaries | Oxfmt checked 47 files and Oxlint checked 35 files. Negative TS, Svelte type/compiler/accessibility fixtures were rejected. Twelve architecture fixtures covered private/server access, relative/alias shortcuts, Svelte scripts, computed imports and a type-only cycle.                                              |
| Source and artifact flow   | Browser build consumed workspace TS source and excluded the probed server-only dependencies. A transitive source edit invalidated four downstream checks/builds. Cache hits restored deleted web/CLI/skill artifacts; a copied CLI bundle ran help outside node_modules. Repeated uncached side effects both executed. |
| Schema collection          | Root-invoked tooling-only `@os/db` collected two private schema files into one reviewed generated history; repeat generation emitted no change. This collection fixture is separate from the SQL runtime fixture, not a second OS migration engine.                                                                    |

The architecture checker is a bounded fixture, not a complete production policy engine. The CLI artifact is a Bun-dependent JS bundle, not a standalone native executable or verified Nix derivation. Raw command logs retain upstream whitespace; source formatting and source/document diff checks passed separately.

## Integration choices for this historical bundle

- Use the official Kit 3-aware `@sveltejs/adapter-node` release line and run its output on **Bun**. The published Kit candidate is tagged `next`, not `rc`. No community adapter port or local dependency patch is selected.
- Supply Kit's request-specific fetch to the Effect client during server loading. Keep Query clients request/component scoped, hydrate before subscribing and give retry/freshness policy one owner. The probe's timings are not an approved OS query policy.
- Configure the server origin correctly. The adapter otherwise infers HTTPS; the loopback HTTP probe used its documented forwarded-protocol option. Production must independently establish canonical-origin/proxy trust through the deployment decision.
- Use `svelte-check --tsgo --incremental`. Non-incremental TS7 checking in the tested release retained stale generated files after component language changes/deletion. The documented incremental mode's manifest cleanup passed the full negative-to-positive diagnostic sequence twice. This is an observed upstream constraint, not a maintainer-acknowledged report; no upstream post, package patch or recurring cache-deletion wrapper was added.
- Use Oxc's parser plus Svelte's compiler AST for the architecture fixture, not TypeScript 6 as a general architecture-parser dependency. Full Svelte template linting remains outside the accepted initial tooling scope.

## Temporary TS6 companion and weekly migration watch

TypeScript 7 is the checker. TypeScript 6 is retained solely for the compiler APIs required by Svelte tooling, not as a second application typechecking toolchain.

During the existing weekly dependency review, check [TypeScript Go support](https://github.com/sveltejs/language-tools/issues/2733), [TypeScript 7 compatibility](https://github.com/sveltejs/language-tools/issues/3063), [content-mapper integration](https://github.com/sveltejs/language-tools/pull/3111), and published Kit/checker/adapter releases. A merged editor PR alone is not enough: the inspected content-mapper work still required TS6.

Remove the companion and obsolete aliases/configuration only when published tooling supports the required Kit generation and Svelte checks without it, adapter peers remain compatible, and generation, TS/Svelte/accessibility diagnostics, production Bun/browser and affected CLI checks pass. Refresh the catalog and lockfile together. Review the stale-output constraint at the same time. This is a review obligation, not an automated monitoring service or promised upstream delivery date.

## Boundaries

No real Google account, cloud provisioning, private ingress, hosting budget, representative-data benchmark, durable backup strategy, Nix package or service-manager lifecycle was verified. Those remain with [Deployment contract](https://github.com/chenxin-yan/os/issues/22), [Backup and recovery](https://github.com/chenxin-yan/os/issues/21), [Desktop distribution and Sync lifecycle](https://github.com/chenxin-yan/os/issues/29), and the Surface/runtime follow-ups in ADR-0007. The disposable database was stopped and removed after the checks. The separately prepared community-adapter peer fix remains unpublished and is not required by this baseline.
