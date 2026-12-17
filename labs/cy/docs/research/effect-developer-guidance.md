# Learning Effect 4 and guiding coding agents in Cy

12 Dec 2026

**Use Effect’s v4 learning path for concepts and the installed package for implementation.** At `c3fed78`, Cy already has `effect` as a [root dev dependency](../../../../package.json), [pinned to 4.2.0](../../../../pnpm-workspace.yaml). Reading the bundled docs requires no additional install. The [live v4 API reference](https://effect.website/docs/v4/api/effect) showed 4.2.1 when checked.

## For developers

Start with the [v4 learning path](https://effect.website/docs/v4). Read `Effect<A, E, R>` as success, possible errors and required services. Skip installation. Practice creating and composing effects, distinguishing expected failures from defects, then bounding concurrency. The [playground](https://effect.website/play) requires no local setup.

Then trace `/api/status` through Cy’s [endpoint](../../packages/core/src/http.ts), [API contract](../../packages/api-client/src/contract.ts), [handler](../../apps/api/src/status.ts) and [server entry point](../../apps/api/src/main.ts). Compare how [layers](https://effect.website/docs/v4/requirements-management/layers) supply dependencies and why the [Node guidelines](https://effect.website/docs/v4/code-style/guidelines) recommend `NodeRuntime.runMain` for graceful shutdown.

For new code, follow the [4.2.0 guide](https://github.com/Effect-TS/effect/blob/effect@4.2.0/LLMS.md): prefer `Effect.gen` inline, `Effect.fn("name")` for reusable functions that warrant a tracing span and `Effect.fnUntraced` otherwise. Decode untrusted input with [Schema](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/SCHEMA.md). Use `Context.Service` for service contracts and `Layer` for implementations.

## For coding agents

[Effect-TS/skills](https://github.com/Effect-TS/skills) targets projects **using** Effect. Its [`effect-ts` setup skill](https://github.com/Effect-TS/skills/blob/main/skills/effect-ts/SKILL.md) recommends a project instruction. Adopt the instruction rather than running setup or installing the separate v3-to-v4 migration skill:

> Before writing Effect code, read `node_modules/effect/AGENTS.md` in full. Follow relevant links into `node_modules/effect/ai-docs/src/`. For unanswered questions, search `node_modules/effect/src/`.

The installed guide matched the tagged `LLMS.md` byte for byte. Its [HTTP testing example](https://github.com/Effect-TS/effect/blob/effect@4.2.0/ai-docs/src/51_http-server/20_testing.ts) demonstrates `HttpApiTest` in memory; Cy’s [runtime test](../../apps/api/test/runtime/status.test.ts) instead exercises the packaged server and PostgreSQL. Keep that coverage.

[Kit Langton’s `effect-solutions`](https://github.com/kitlangton/effect-solutions) is third-party, opinionated guidance. Its [0.5.3 CLI](https://registry.npmjs.org/effect-solutions/0.5.3) depends on Effect `4.0.0-beta.59`. Cy’s developer machine already has this version on `PATH`. Don’t use it as Cy’s version reference.

## Diagnostics trial and review

In a disposable clone on x86_64 Linux under `nix develop`, [@effect/tsgo 0.76.2](https://github.com/Effect-TS/tsgo/tree/%40effect/tsgo%400.76.2#supported-package-versions) supported Cy’s TypeScript 7.0.2, Oxlint 1.96.0 and tsrs 7.1.0-beta.tsrs7. The [older plugin](https://github.com/Effect-TS/language-service) directs TypeScript 7 users here. The Linux install added about 331 MiB of development tools. No install hook or compiler patch was needed.

- A standalone `Effect.log('forgotten')` and a missing `return yield*` passed stock TypeScript and Oxlint. Both failed [Effect diagnostics](https://github.com/Effect-TS/tsgo/blob/%40effect/tsgo%400.76.2/docs/rules/floating-effect.md). Without an explicit LSP configuration the command checked zero files and still exited 0. Passing `--lspconfig {}` checked all 35 files without changing editor settings.
- The [Effect Oxlint preset](https://github.com/Effect-TS/tsgo/blob/%40effect/tsgo%400.76.2/docs/README.md) also caught the fixture under `effect-tsgo vp lint`, but stock `vp lint` rejected the unknown plugin. Use standalone diagnostics alongside the normal compiler and linter instead.
- On `c3fed78` the default checks found a missing return at server startup, two generic error diagnostics and 15 unstable API warnings. After the focused fixes, only the warnings remained. Review those dependencies during upgrades as [ADR-0020](../adr/0020-node-26-vpx-and-dependency-exceptions.md) requires. Keep the error-only gate and run the [full advisory report](../../README.md#checks) when reviewing changes.
- The code review also identified wall-clock reads, a redundant generator wrapper and a failure window between creating a temporary database and registering cleanup. Use Effect’s clock, `Effect.fnUntraced` and `Effect.acquireUseRelease` respectively. The separate server commands keep their synchronous subprocess calls; the HTTP host already uses `NodeRuntime.runMain`. Keep Crust and Drizzle per [ADR-0003](../adr/0003-tech-stack.md).

## Other bundled guidance and testing

- The [agent instructions](../../AGENTS.md) point to both installed guides. Drizzle Kit’s skill includes topic files on migration history, generation and output modes.
- **When Tasks needs portable tests**, [@effect/vitest 4.2.0](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/vitest/README.md) supports Cy’s Vitest 5.1.2. Use `it.effect` and `TestClock` for time-dependent logic; keep real Postgres and process tests for runtime behavior.
