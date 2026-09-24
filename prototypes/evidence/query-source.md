# Code Context

## Files Retrieved
1. `@tanstack/svelte-query@6.2.4/package.json` (lines 1–5, 38–43) — published version and exact core dependency.
2. `@tanstack/svelte-query@6.2.4/src/createQuery.ts` (lines 77–87) — `createQuery` overload and arguments.
3. `@tanstack/svelte-query@6.2.4/src/createMutation.svelte.ts` (lines 171–207, 227–243) — mutation signature, mutate/mutateAsync behavior.
4. `@tanstack/svelte-query@6.2.4/src/QueryClientProvider.svelte` (lines 1–21), `src/context.ts` (lines 8–45), `src/useQueryClient.ts` (lines 1–25) — context provider and client lookup.
5. `@tanstack/svelte-query@6.2.4/src/useHydrate.ts` (lines 5–41) — restore dehydrated state into explicit or contextual client.
6. `@tanstack/query-core@5.103.2/src/queryClient.ts` (lines 79–96, 462–482, 556–597, 599–645) — instance-owned cache, invalidation, current SSR query API, deprecated APIs.
7. `@tanstack/query-core@5.103.2/src/hydration.ts` (lines 200–211, 224–246, 248–269) — dehydrate/hydrate signatures and defaults.
8. `@tanstack/query-core@5.103.2/src/types.ts` (lines 130–134, 176–200) — query function and `AbortSignal` contract.
9. `@tanstack/svelte-query@6.2.4/src/createBaseQuery.svelte.ts` (lines 19–46, 73–101) — reactive observer, eager subscription, restoring behavior.

## Key Code

**Version pairing:** the published Svelte package is v6.2.4, but depends on `@tanstack/query-core` **5.103.2** (`package.json:3, 38–43`). There is no query-core 6.2.4 tarball; do not assume matching package version numbers.

**SSR APIs:** `new QueryClient(config?)`; `await client.query({queryKey, queryFn, ...})` returns data and throws failures (core `queryClient.ts:556–597`). `queryClient.prefetchQuery(options): Promise<void>` still exists but is explicitly deprecated and swallows errors (`:599–645`). `dehydrate(client, options?): DehydratedState` includes successful queries by default (`hydration.ts:208–245`; default success predicate at `:180–185`). `hydrate(client, Partial<DehydratedState>, options?): void` restores state (`:265–269`). Adapter helper: `useHydrate(state?, options?, queryClient?)` (`useHydrate.ts:33–41`); `HydrationBoundary` is also exported.

**Per-request load + per-render client shape (illustrative):**

```ts
// +page.server.ts (or server load in +layout.server.ts)
import { QueryClient, dehydrate } from '@tanstack/svelte-query'
import { postOptions } from '$lib/posts'

export async function load({ params }) {
  const client = new QueryClient()
  await client.query(postOptions(params.id))
  return { dehydratedState: dehydrate(client) }
}
```

```svelte
<!-- +layout.svelte: client belongs to this component instance, never module scope -->
<script>
  import { QueryClient, QueryClientProvider, useHydrate } from '@tanstack/svelte-query'
  let { data, children } = $props()
  const client = new QueryClient()
  useHydrate(data?.dehydratedState, undefined, client)
</script>
<QueryClientProvider {client}>{@render children()}</QueryClientProvider>
```

```svelte
<!-- page component below the provider -->
<script>
  import { createQuery } from '@tanstack/svelte-query'
  import { postOptions } from '$lib/posts'
  let { data } = $props()
  const post = createQuery(() => postOptions(data.id))
</script>
```

A `QueryClient` owns its caches as instance fields (`queryClient.ts:79–96`); creating one inside each server load avoids cross-request cache/data leakage. Never export a server-module singleton. Ensure layout and load data flow match the app’s route tree. QueryClientProvider sets Svelte context synchronously and mounts/unmounts client (`QueryClientProvider.svelte:7–18`); `createQuery` takes a reactive zero-argument accessor and optionally a client accessor (`createQuery.ts:77–87`), otherwise it uses nearest context. Explicit-client hydration above is important because the provider itself is a child and its context is not available in its parent’s script. Alternatively hydrate inside a child / use `<HydrationBoundary state={...}>` under the provider.

Put query key/function/options in one shared options helper used by server `client.query(...)` and browser `createQuery(() => ...)`. Set a shared nonzero `staleTime` (for example 30 seconds) to prevent an immediate browser fetch of freshly hydrated data: hydration restores cached timestamps; Svelte’s query observer subscribes eagerly (`createBaseQuery.svelte.ts:73–101`) and default-stale queries can refetch on mount. With default staleTime 0, avoiding a duplicate initial browser request is not guaranteed. Keep `dehydratedState` to serializable successful results; the default predicate excludes errors (`hydration.ts:180–227`).

**Mutation:** `createMutation(() => ({ mutationFn, onSuccess }))` returns `mutate` and `mutateAsync`; get the client with `useQueryClient()` in the component and return/await `client.invalidateQueries({queryKey: [...]})` from the callback. Signature is options accessor plus optional client accessor (`createMutation.svelte.ts:171–179`); the built result exposes `mutateAsync` (`:227–243`). `invalidateQueries(filters?, options?): Promise<void>` marks matching queries stale then refetches active by default (`queryClient.ts:462–482`).

**Cancellation:** query functions receive a context with `signal: AbortSignal`, `queryKey`, `client`, and `meta` (`types.ts:130–134, 176–200`). Use e.g. `queryFn: ({ signal }) => fetch(url, { signal })`; for Effect HTTP, adapt/forward this signal to the Effect fiber/request cancellation mechanism—the TanStack signature does not itself cancel arbitrary Effect work. `cancelQueries({queryKey})` is available through the client for imperative cancellation.

## Architecture

SvelteKit server load constructs a fresh cache owner, executes the shared query definition, and returns `dehydrate(client)` as load data. A component-instance client is hydrated before descendant query components render; the provider supplies that client via Svelte context. Shared keys/options let the observer find the transferred cache entry rather than starting another request. Mutations operate through the same client and invalidate query-key filters.

## Required differences vs v5-era docs

- Use the exact v6.2.4 Svelte package with core **5.103.2**; this is not core v6.
- In this core release, `queryClient.query()` is the preferred imperative load/prefetch primitive; `prefetchQuery()` / `fetchQuery()` are deprecated. `query()` throws on failure, whereas deprecated `prefetchQuery()` suppresses errors.
- Svelte APIs are Svelte 5 runes style: `createQuery(() => options)` and `createMutation(() => options)`, not an options object directly. The provider uses snippet children (`{@render children()}`); mutation button events use `onclick` in package examples.
- For no initial browser reread, add shared nonzero `staleTime`; dehydration alone does not make immediately-stale data fresh.
- Treat SSR client scoping as mandatory: one new `QueryClient` per load/request, no server module singleton.

## Source Provenance

Inspected the exact npm tarballs `@tanstack/svelte-query@6.2.4` and its declared dependency `@tanstack/query-core@5.103.2` (source under each extracted `package/src`). `@tanstack/query-core@6.2.4` does not exist in npm; 5.103.2 is the matching published core source. No repository files or dependencies were changed.

## Start Here

Open `@tanstack/query-core@5.103.2/src/queryClient.ts` around lines 556–645 for the critical current/deprecated SSR API distinction, then `@tanstack/svelte-query@6.2.4/src/useHydrate.ts` and `src/QueryClientProvider.svelte` for the client hydration/context arrangement.
