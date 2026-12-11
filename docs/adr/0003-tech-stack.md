---
status: accepted
---

# Postgres and a shared Effect HTTP contract, with SvelteKit and Crust Surfaces

Use Node LTS, TypeScript 7 and Effect v4 in one monorepo, with Postgres for structured Stores, Drizzle's native Effect integration for SQL authoring, and Effect HttpApi as the shared domain transport. SvelteKit and Crust are Surfaces over that contract, not alternative implementations of Module logic. These are accepted architecture choices. [ADR-0012](0012-runtime-and-development-tooling.md) supersedes this decision's Bun runtime and earlier tooling selection; domain, SQL and Surface boundaries remain unchanged. The [earlier Bun baseline](../research/stack-compatibility.md) preserves bounded evidence, not verification of the replacement bundle.

> **Update, 11 Dec 2026:** the owner looked at [Reylo](https://github.com/reylosql/reylo) (typed `.sql` imports) as a replacement for Drizzle and kept Drizzle ([brief](../research/reylo-vs-drizzle.md)). Reylo needs a live database to type-check and to bundle, needs TypeScript 7.1 (a release candidate), and commits each migration in its own transaction. Look again when TypeScript 7.1 is stable and Reylo type-checks from a committed or Nix-built artifact. Keeping queries inside each Module's private Store keeps a later switch cheap.

## Store and schema ownership

- Choose Postgres over SQLite to keep the Store independent of API and worker deployments. The owner values that deployment freedom enough to accept a separate service; no throughput requirement or measured speed advantage drove the choice. This does not require multiple API replicas or separate workers immediately, nor guarantee zero downtime.
- Keep Atlas as ordinary files and preserve the authority rules in [ADR-0001](0001-module-boundaries.md). This is the structured Store substrate, not a replacement for external-provider authority or a decision on Calendar interoperability.
- Use Drizzle's native Effect Postgres driver on `@effect/sql-pg`, not a Promise wrapper or a second pool. Table-derived query typing, autocomplete and generated migrations justify the extra dependency over handwritten Effect SQL. Drizzle delegates transactions to the Effect client; its additional query-error wrapper must be translated at the Module interface.
- Effect Schema remains the runtime validation/serialization language for domain and HTTP contracts. Drizzle owns relational declarations and can derive Effect row/insert/update schemas; inferred query types are not runtime validation. Keep persistence schemas inside their owning implementation where appropriate, and do not expose whole tables as API contracts or duplicate validators in another schema library.
- Modules access other Modules through interfaces, never tables. A shared Postgres service does not grant cross-Module SQL access. Standard Postgres data, SQL migrations and export/restore must remain usable outside the production host; migration away from Drizzle would still require rewriting its query declarations.

## Migrations and recovery

Use generated, reviewed forward migrations with one Drizzle migration history and one explicit deployment migration step. Do not use schema push against live data or run competing migration systems from API/worker startup. A failed migration blocks the release. Review destructive changes and backfills and take a recoverable backup before destructive changes; recovery can require maintenance and restore. Rolling old/new schema compatibility and automatic down-migrations are not promised.

Postgres export/restore and portable deployment must satisfy [ADR-0002](0002-hosting-and-access.md). [ADR-0017](0017-backup-and-recovery.md) selects independent backup consistency, retention, keys and restore testing; neither snapshots nor migrations alone satisfy it. Hosting capacity and the budget remain unverified.

## One API, distinct Surfaces

Use Effect HttpApi only, rather than maintaining both HttpApi and Effect RPC contracts. Web, CLI and agent-facing operations use the same HTTP domain contract and Schema validation. A SvelteKit server load is still a Surface caller: it does not bypass the API to call Stores. Framework page transport does not create another domain API.

**Web:** SvelteKit 3 with default SSR, hydration and client navigation. [ADR-0021](0021-one-web-app-with-module-slices.md) keeps it as one app with a slice per Module and records when to revisit Effect UI. Native Svelte state owns drafts and other presentation state; Effect handles typed API/async operations. TanStack Svelte Query owns reusable server-data caching and the mutation lifecycle; Kit loads feed the SSR/hydration flow rather than independently caching the same resources. Use Kit's request-specific fetch during loading, keep SSR state request-scoped, and give retry/cancellation policy an explicit owner instead of stacking automatic retries.

Do not add web-only business logic or duplicate every API operation in Kit remote functions/form actions. Presentation adapters can be considered for a concrete need, but must delegate domain operations to HttpApi. Prefer TanStack libraries where a real requirement fits; this is not a mandate to install the whole ecosystem or replace Kit's router.

Choose SSR for useful initial content and the owner's interest in SvelteKit, accepting a UI server and adapter lifecycle rather than a static SPA. Use the Svelte-maintained `@sveltejs/adapter-node` Kit 3 release line and run its generated server on **Node 26 LTS**. Kit 3 and adapter-node 6 are stable since 1 Oct 2026. The earlier probe verified the combined Effect/Query path on Bun; SSR, hydration, navigation, request scoping and draining shutdown must now pass the Node/Vite+ gate. No community adapter port or local patch is selected. If compatibility fails, return to the owner rather than silently changing runtime/framework or disabling SSR.

Performance is an acceptance concern, not a framework guarantee: prioritize desktop interaction performance while retaining first-class phone support. Measure production startup, navigation and mutations with representative data; avoid request waterfalls, duplicate hydration fetches, unnecessary browser dependencies and unbounded result rendering. [ADR-0007](0007-headless-first-surfaces.md) records the accepted Surface scope, polling/offline policy and performance targets; [ADR-0014](0014-surface-runtime.md) specifies concrete request/query behavior and benchmark profiles; rich-text fidelity remains its separate prototype decision.

**CLI:** Crust with its official Effect adapter and packaged skill tooling. Crust owns invocation/parsing/presentation; the adapter bridges Effect Layers, errors and cancellation. Choose it for declarative command authoring, command-derived skills and extension/build hooks. The owner authors Crust and can fix framework defects upstream; keep Cy-specific behavior in this repo and avoid local dependency patches.

Agents invoke this same CLI as ordinary users. Crust command metadata describes CLI syntax and guidance; HttpApi remains the domain contract. Generated skills do not enforce permissions, confirmations or retry safety. [ADR-0006](0006-agents-use-the-cli.md) defines the v1 agent boundary and shared CLI contract; [ADR-0007](0007-headless-first-surfaces.md) requires headless-first domain coverage without a TUI. No separate MCP server or bespoke agent-tool layer is required, and no Surface exposes Stores directly.

## Tooling and release discipline

- One monorepo using pnpm workspaces and project-local Vite+ with Vite Task as the sole orchestrator. [ADR-0008](0008-monorepo-contract.md) and the [repository contract](../../README.md) settle package layout, task/cache rules, catalogs and development checks, including the CLI's local Sync runtime exception. Final Module build order remains with the architecture map; this is a specification, not a scaffold.
- Use TypeScript 7 for typechecking. Svelte tooling may temporarily retain TypeScript 6 solely for its compiler APIs, not as a second application typechecking toolchain. Follow the [weekly upstream migration watch and removal criteria](../../README.md#temporary-ts6-companion); migrate away from the companion only after published support and the relevant checks pass.
- Pin exact compatible dependency versions and commit the lockfile when implementation begins. Keep one shared Effect version/copy across adapters. Review upgrades weekly; adopt them only after relevant checks pass, never automatically upgrade production.
- Depend on Effect's HTTP/HttpApi and SQL capabilities plus Schema and the Node/Postgres adapters. Since Effect 4.0 the module paths are `effect/http`, `effect/http-api` and `effect/sql`, not the old standalone v3 packages; they remain marked unstable ([ADR-0020](0020-node-26-vpx-and-dependency-exceptions.md)). Choosing Effect v4 does not adopt its CLI, RPC, cluster, workflow engine or AI modules; those need a concrete requirement from their owning decisions.
- Establish a new exact pnpm catalog/lockfile through [Node and Vite+ stack verification](https://github.com/chenxin-yan/cyanlabs/issues/32). Published version/peer metadata and the old Bun catalog do not certify this bundle. The only prerelease exception is Drizzle's 1.0 RC line ([ADR-0020](0020-node-26-vpx-and-dependency-exceptions.md)); the [repository contract](../../README.md#development-and-release-contract) owns the complete tool policy.

The architecture direction is accepted; replacement compatibility and the `vpx` development runner remain gated. Reuse historical fixtures, rerun affected checks and preserve new immutable evidence before relying on the bundle. Real private ingress, capacity and recovery verification remain in [Deployment contract](https://github.com/chenxin-yan/cyanlabs/issues/22). Synthetic integration checks do not establish production performance, hosting or recovery guarantees.

## References

- [Tech stack: Store, API style, web/CLI frameworks on Bun + Effect](https://github.com/chenxin-yan/cyanlabs/issues/4), partially superseded by [Reconsider runtime and development tooling](https://github.com/chenxin-yan/cyanlabs/issues/31)
- [Published Effect rc.117 exports](https://registry.npmjs.org/effect/4.0.0-rc.117), [Postgres driver](https://unpkg.com/@effect/sql-pg@4.0.0-rc.117/src/PgClient.ts), [SqlSchema](https://unpkg.com/effect@4.0.0-rc.117/src/unstable/sql/SqlSchema.ts)
- [Drizzle native Effect driver](https://unpkg.com/drizzle-orm@1.0.0-rc.5-ab785fc/effect-postgres/driver.js), [transactions](https://unpkg.com/drizzle-orm@1.0.0-rc.5-ab785fc/pg-core/effect/session.js), [Effect schema generation](https://unpkg.com/drizzle-orm@1.0.0-rc.5-ab785fc/effect-schema/schema.js)
- [SvelteKit rendering](https://svelte.dev/docs/kit/page-options), [data loading](https://svelte.dev/docs/kit/load), [Node adapter](https://svelte.dev/docs/kit/adapter-node), [TanStack Query SSR integration](https://tanstack.com/query/latest/docs/framework/svelte/ssr)
- [Crust Effect integration](https://crustjs.com/docs/modules/effect), [agent skills](https://crustjs.com/docs/modules/skills), [extensions](https://crustjs.com/docs/guide/extensions)
