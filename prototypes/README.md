# Disposable combined stack verification

This branch holds executable evidence for [Task: verify the selected Bun stack and record compatible version pins](https://github.com/chenxin-yan/os/issues/23), not production Modules. The main architecture spec remains in the main worktree.

`package.json` is now the single exact-version catalog and `bun.lock` the combined installation lock. `stack/` retains SQL/API/CLI/runtime probes; `kit3-bun/` builds and browser-tests Kit 3 on Bun; `packages/api-client/` exports TypeScript source shared by both Surfaces. Archived standalone locks under `evidence/` preserve the earlier, independent results; do not install from them for the combined gate.

Typechecking uses the explicitly named TypeScript 7 alias, including `svelte-check --tsgo`. TypeScript 6 remains only the Svelte compiler-API companion. The architecture parser must not repurpose TS6 as a general checker dependency; `evidence/tooling-plan.md` suggested this under an assumption that conflicts with the owner's restriction, so that suggestion is not adopted. Oxc's published parser is the candidate for the separate architecture gate.

```sh
bun install --frozen-lockfile --ignore-scripts
(cd stack && bun run typecheck && bun test runtime/cli.test.ts runtime/identity.test.ts && bun run test:portable)
(cd kit3-bun && bun run check && bun --bun run build)
(cd kit3-bun && CHROMIUM_PATH=/path/to/chromium node node_modules/@playwright/test/cli.js test)
```

The database tests additionally require a disposable Postgres instance; see `stack/README.md`. Bun discovers only `stack/runtime`, Vitest only `stack/portable`, and Playwright only the web test file.

## Integration shape

The CLI and web use the same source-exported Effect HttpApi client and contract. A synthetic API host owns per-cookie counters in memory, deliberately using the same Query key across owners so accidental global SSR caching is observable. This is diagnostic state, not a new OS domain or authentication design. SQL behavior remains covered by the independent persistence tests.

Kit server loads create request-local Query clients and supply Kit's request-specific fetch to the Effect transport. Page instances hydrate the server payload before creating Query observers; the layout's provider is component-instance scoped. Query owns mutation/invalidation; there are no Kit domain form actions or remote-function duplicates. The probe uses a 30-second freshness window, disabled Query retries and Query AbortSignal → Effect fiber cancellation. Those values exercise integration, not a final OS freshness/retry policy.

The loopback-only Kit hook forwards `/api/*` to the separate Bun API process; it contains no domain logic. Browser tests simulate an HTTP reverse proxy by sending `x-forwarded-proto: http` and setting the adapter's supported `PROTOCOL_HEADER`. Without that configuration the adapter infers HTTPS, so serializing the inferred origin gives the browser an unusable HTTPS API URL. Production ingress must independently configure a canonical origin or trusted proxy headers; this fixture does not establish proxy trust.

## Evidence status

The initial Query behavior test failed on the missing API value before implementation (`kit3-bun/query-red.log`). `verification.log` records the final all-gates command and exit outcome. Earlier `combined-*` and standalone logs are historical checkpoints, not the final verdict.

The portable host tools were Node 26.9.0 and Bun 1.4.2. The disposable DB was Postgres 18.4, image `docker.io/library/postgres@sha256:4aabea78cf39b90e834caf3af7d602a18565f6fe2508705c8d01aa63245c2e20`. Playwright used existing Nix Chromium 153.0.8010.52 because the cached Playwright browser lacked a system library. No browser check was skipped; Safari/real-phone support and the Playwright-bundled browser are not certified.

For the complete repeatable check, start the above image with container name `os-stack-compatibility-pg`, disposable database `os_stack_probe`, loopback-only port publishing and temporary storage. Set `PROBE_DATABASE_URL` to that database and `CHROMIUM_PATH` to a working Chromium executable, then run:

```sh
bash tooling/verify.sh
```

The script requires a frozen lockfile, checks formatting/lint and TS7 types, runs Bun/Vitest/browser and negative tooling fixtures, verifies root schema collection, and proves Turbo source invalidation/artifact restoration. It never starts production services or contacts a provider. Stop/remove the disposable container afterward; `stack/restore.sh` assumes the above container name.

## What the gates establish

- One physical Effect runtime identity across 26 installed/workspace consumers, including Alchemy and the web/shared contract. No peer overrides or split Effect copies.
- Native Effect/Drizzle SQL decoding and schema validation, parameterization, failed transaction/migration rollback, repeat migration history, cancellation, physical connection cleanup, and ordinary Postgres dump/restore.
- One source-exported HTTP contract/client used by Bun-hosted API, Crust and Kit 3. Concurrent cookie-scoped SSR snapshots, no initial browser reread, mutation/cache refresh, shared CLI/web state, domain payload rejection, client navigation, and graceful SIGINT/SIGTERM draining.
- Production browser bundle inspection includes the source-exported client and excludes the probed server-only SQL/Bun/Alchemy dependencies and Node compatibility stubs. The emitted module list is a diagnostic artifact, not something to expose in a production app.
- Oxfmt's npm/Node Svelte path and Oxlint TS script rejection; compiler, TS script and accessibility rejection in Svelte; 12 negative architecture fixtures including relative/alias shortcuts, Svelte scripts, computed imports and a type-only cycle. This checker is a bounded fixture implementation, not the full future production policy engine. Its branches were exercised after implementation; the browser API behavior and formatting/type errors have explicit red/green evidence.
- Scriptless source-transit nodes propagate edits from `@probe/counter` through `@os/api-client` to both applications. Four build/check tasks miss after a transitive source edit. A warm run restores deleted web, CLI and skill artifacts; the copied CLI bundle runs help without node_modules or resource acquisition. Two uncached side-effect invocations both execute. Full Turbo summaries are under `evidence/cache-*`.
- Root-invoked tooling-only `@os/db` collects two private schema files into one reviewed collection-test history; repeat generation emits no change. This is a separate schema-collection fixture from the SQL runtime fixture's history, not two migration systems for an OS deployment. Runtime application imports do not use `@os/db`.

## Upstream constraints retained

`svelte-check --tsgo` without `--incremental` left stale generated files after changing a component from TS to JS or deleting it. Installed 4.7.6 source only prunes persisted manifest entries in incremental mode. The selected command uses the documented `--tsgo --incremental`; the complete invalid-TS/invalid-Svelte/a11y/syntax/deletion sequence passed twice. No dependency patch or recurring cache-delete wrapper is used. When switching an existing non-incremental workspace, start with a fresh generated cache; our one-time investigation backup is not an application mechanism.

Kit 3 also uses `$app/env`, `@sveltejs/kit/hooks` types and package subpath imports instead of Kit 2's `$app/environment`, old hook-type location and implicit `$lib`. This fixture uses ordinary within-package relative imports. Kit `next` and adapter `next` are prereleases, not an `rc` distribution tag or stability guarantee.

The TypeScript 6 companion remains temporary. During weekly dependency review, follow the ticket's upstream migration watch; remove TS6 and obsolete aliases only when published tooling supports TS7 alone and generation, diagnostics, production Bun/browser and CLI gates pass.

These checks do not establish production private ingress, budget/capacity, benchmarks, durable recovery, Alchemy provider provisioning or Nix/service-manager packaging. Those remain the separate deployment, recovery and desktop decisions. The synthetic counter is not a production Module, authentication design or approved OS query policy.

Read-only source research is retained under `evidence/`. Inspect the installed source and executable results before adopting its suggestions. No dependency patches, incompatible overrides, public upstream posts or cloud provisioning are used.
