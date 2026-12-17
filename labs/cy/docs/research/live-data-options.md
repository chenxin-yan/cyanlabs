# Reactivity re-check: can the OS get "Convex-like" live views?

Evidence date: 5 Dec 2026. Effect 4.2.0 (published 2 Dec 2026) was read from its published source at `unpkg.com/effect@4.2.0/src/…`. Nothing was installed or run. "V" = verified from a source. "I" = my inference.

## Answer in three sentences

Effect 4.2 has no native Convex-style live query, but it does have every part of a small, manual-key version. Reactivity is a keyed in-process invalidation service (`effect/reactivity`), `HttpApi` can now stream typed server-sent events (`HttpApiSchema.StreamSse`), and Effect UI's `Query.StreamService` is a client cache that follows a pushed stream. **Recommendation: keep Postgres, Drizzle and the single HttpApi contract; add one SSE "something changed" stream built on `Reactivity` that tells TanStack Query what to refetch, keep slow polling as the safety net, and do not adopt a sync engine.** This can wait until the web app, provided the Tasks Module publishes a Reactivity key after each commit from day one; adopting any engine cannot wait, because it changes the Store and API shape of the first Module.

## Comparison

| Option                                                       | Push to clients? | New code (I)                 | Fits ADR-0003 "HttpApi only"? | Lock-in               | Ops weight             | Verdict                                     |
| ------------------------------------------------------------ | ---------------- | ---------------------------- | ----------------------------- | --------------------- | ---------------------- | ------------------------------------------- |
| A. 5 s polling (today)                                       | No               | 0                            | Yes                           | None                  | None                   | Fallback only                               |
| **B. HttpApi SSE hint + `Reactivity` + TanStack invalidate** | Yes              | ~100 lines                   | **Yes**                       | None                  | None                   | **Recommended**                             |
| C. HttpApi SSE streaming full results (`Reactivity.stream`)  | Yes              | B + ~20 lines per view       | Yes                           | None                  | None                   | Later, per view, only if refetch cost shows |
| D. Rpc streaming over WebSocket                              | Yes              | ~150 lines + second contract | **No**                        | None                  | Caddy WebSocket path   | Reject                                      |
| E. Postgres LISTEN/NOTIFY                                    | Not alone        | +~40 lines                   | Yes                           | None                  | None                   | Add only if a second writer process appears |
| F. Logical replication (pg-logical-replication)              | Not alone        | 300+ lines                   | Yes                           | None                  | Slot and WAL disk risk | Reject for now                              |
| Zero 1.12.0                                                  | Yes              | Rewrite reads                | Bends it                      | Medium                | zero-cache + replica   | No                                          |
| Electric + TanStack DB (RC)                                  | Yes (HTTP)       | Rewrite reads                | Reads bypass HttpApi          | Medium                | Electric service       | Watch                                       |
| Convex self-hosted                                           | Yes              | Rewrite Store                | **No**                        | High (FSL, own model) | Backend service        | No                                          |
| LiveStore 0.5.1                                              | Yes              | Rewrite Store as events      | No                            | Medium                | Sync backend           | No                                          |
| PowerSync, InstantDB, Jazz, Triplit, Supabase Realtime       | Yes              | Rewrite                      | No                            | Varies                | Varies                 | No                                          |

## Evidence

### 1. What Effect 4.2.0 itself provides

All of these modules are marked `@stability unstable` in 4.2.0: `reactivity`, `http-api`, `sql`, `rpc`, `eventlog`, `ui` and `encoding/Sse`. ADR-0003 and ADR-0020 name only http, http-api and sql. The real list is wider. In 4.2.0 the paths are `effect/reactivity`, `effect/http-api`, `effect/ui` and so on (no `unstable/` prefix). Effect UI ships inside `effect` since 4.2.0, not as a separate `@effect/ui`. Only `@effect/ui-native`, `ui-opentui` and `ui/devtools` are separate packages (V: package.json, release notes).

| Piece                                   | What it does (V)                                                                                                                                                                                                                                                             | Push or client-only                   | Stability |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------- |
| `Reactivity` service                    | "Process-local invalidation." Registers handlers per key, `mutation`/`invalidate`, and `query`/`stream` that run an effect once and again on each matching invalidation. It does not cache values.                                                                           | Neither: same-process only            | unstable  |
| `Atom`, `AtomHttpApi`, `AtomRpc`        | Typed client atoms. `reactivityKeys` on a query atom re-runs it when a `Reactivity.mutation` with that key fires **in the same process**. `AtomRpc` can pull a streaming Rpc.                                                                                                | Client-side invalidation only         | unstable  |
| `SqlClient.reactive`, `reactiveMailbox` | Wrappers over `Reactivity.stream`/`query`. Inside `withTransaction`, invalidations fire after the outermost commit, never on rollback.                                                                                                                                       | Same-process only, not Postgres-aware | unstable  |
| `HttpApiSchema.StreamSse`               | Typed SSE success response with `keepAlive`. The generated client decodes it (`sseOptions`). Response-only.                                                                                                                                                                  | **Server push**                       | unstable  |
| `encoding/Sse`                          | Parser and encoder. **No auto-reconnect and no `Last-Event-ID` handling**; a `retry:` field surfaces as a failure the caller must act on.                                                                                                                                    | Helper                                | unstable  |
| `Rpc` streaming                         | `RpcServer.layerHttp` defaults to WebSocket. The socket client reconnects (default backoff capped at 5 s) but **fails in-flight streams rather than re-subscribing**.                                                                                                        | Server push                           | unstable  |
| `eventlog`                              | Journal with handlers, remote replicas and `groupReactivity`. The unencrypted server streams backlog plus live changes, but ships only an in-memory store (SQL variants exist as separate modules, not inspected). An event-sourcing model, not a view of relational tables. | Push, different data model            | unstable  |
| Effect UI `Query` (since 4.2.0)         | Keyed cache with `staleTime`, `refetchInterval`, `invalidate`, `reactivityKeys`. `StreamService` "follows a Stream… when the server pushes changes", for example a sync engine subscription.                                                                                 | Client half of push                   | unstable  |

Two further facts (V). Atom bindings exist for React, Solid and Vue only (`packages/atom/{react,solid,vue}`), so there is no Svelte Atom binding. `@effect/sql-pg` 4.2.0 has `listen(channel)` (a Queue, holds a pooled connection, fails the queue on connection loss, no auto-reconnect) and `notify`.

**Is there a native Convex live query? No (I).** Convex tracks what a deterministic query read and re-runs it. Effect's keys are declared by hand, matching is by key string, and nothing guarantees a consistent snapshot. What does exist is a manual pipeline: write → `Reactivity.invalidate` after commit → `Reactivity.stream(keys, queryEffect)` as an SSE endpoint. Its first event is the current result and every invalidation re-runs it. Because the first event is a snapshot, a reconnect resynchronises by design, so a missed event cannot leave a view stale (I, from the `query` code: the handler registers before the first run).

**Tasks list, minimal sketch (untested, I):**

```ts
// Tasks service, after each write (fires after commit inside sql.withTransaction)
Reactivity.mutation({ tasks: [id] });
// HttpApi endpoint: success: HttpApiSchema.StreamSse({ data: Tick, keepAlive: "15 seconds" })
// handler: Reactivity.stream(["tasks"], Clock.currentTimeMillis.pipe(Effect.map(tick => ({ tick }))))
// web (fetch-based SSE client): on every event and on every (re)connect:
queryClient.invalidateQueries({ queryKey: ['tasks'] });
```

Variant C replaces the tick with `listTasks(filters)` as the streamed value. Whether Drizzle's Effect driver transactions go through `SqlClient.withTransaction`, so the defer-until-commit rule applies, was not checked. ADR-0003 says Drizzle delegates transactions to the Effect client, so it probably does. Probe it first.

### 2. Why the single-process rule makes B enough

ADR-0018 puts the Sync hub, Mail polling and Calendar polling inside `os-api`. The web, CLI, agents and desktop replicas all write through HTTP. So every writer is the one Node process, and in-process invalidation sees every change (I). The only exceptions are migrations and restores, which run with the API stopped.

| Design                  | Missed events and reconnect                                                                                                                                                              | Ordering                                                                                                                                                                                                            | CLI and HttpApi rule                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| B (SSE hint)            | Server restarts drop streams. Client reconnects with backoff, then refetches everything active. Keep a 30–60 s poll for silent failures.                                                 | Not needed: hints only say "refetch"                                                                                                                                                                                | The stream is an ordinary HttpApi endpoint. The CLI ignores it. |
| E (LISTEN/NOTIFY)       | Ephemeral. The listener must reconnect, re-run `LISTEN`, then rescan.                                                                                                                    | Per PG 18: same-transaction order kept, cross-transaction in commit order, identical payloads in one transaction merged, payload under 8,000 bytes, delivered only on commit (V: postgresql.org/docs/18/sql-notify) | Invisible to clients                                            |
| F (logical replication) | Slot survives restarts, but an idle consumer makes Postgres retain WAL. This clashes with the 85 % disk rule (I, general Postgres behaviour, not re-fetched). Needs `wal_level=logical`. | Strict commit order                                                                                                                                                                                                 | Invisible to clients                                            |
| D (Rpc)                 | In-flight streams fail on reconnect (V). Needs a second contract.                                                                                                                        | Per stream                                                                                                                                                                                                          | **Breaks ADR-0003**                                             |

**One real conflict with ADR-0014 (I from V).** ADR-0014 requires `X-OS-Request: 1` on every API request, reads included. Browser `EventSource` accepts only a URL and `withCredentials` (V: MDN), so it cannot send that header. Use the fetch-based stream that Effect's generated client already uses, not `EventSource`. It also means writing the reconnect loop yourself, since neither `Sse` nor the client does it.

### 3. Existing engines, December 2026

| Engine             | Version                                                                                                                              | Licence                                                                                                           | Postgres relationship                                                                                                                                                                               | Client support                                                                               | Replaces in our stack                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------- |
| Convex (self-host) | npm `convex` 1.51.1 (Apache-2.0). Backend publishes rolling "precompiled" prereleases (latest 5 Dec 2026). No pinned release number. | **FSL-1.1-Apache-2.0**, converts to Apache 2.0 two years after each version                                       | Owns its database                                                                                                                                                                                   | `convex-svelte` 0.15.1 (Kit 2 or 3); no Effect                                               | Store, Drizzle, domain functions       |
| Zero               | `@rocicorp/zero` 1.12.0                                                                                                              | Apache-2.0                                                                                                        | Replicates **from** your Postgres (15+, `wal_level=logical`, direct connection) into a SQLite replica in `zero-cache`. Needs query and mutate endpoints in your API. Docs example runs on one node. | Exports for react, solid, react-native; community `zero-svelte` 2.0.1; plain JS client       | TanStack Query reads and the read path |
| Electric           | client 1.5.28. **Joined Databricks/Neon, 11 Aug 2026.**                                                                              | Apache-2.0                                                                                                        | Read-path only, syncs from your Postgres over HTTP "shapes"; writes stay in your API                                                                                                                | Framework-free; TanStack DB `1.0.0-rc.1.7` (MIT) and `@tanstack/svelte-db` rc.1.7            | Polling reads (writes untouched)       |
| PowerSync          | `@powersync/web` 2.7.1                                                                                                               | Service repo LICENSE is Apache-2.0; an earlier PowerSync blog says Functional Source License (see Contradictions) | Replicates from Postgres (logical replication, read-only role)                                                                                                                                      | No `@powersync/svelte` on npm (404)                                                          | Reads, plus an upload path             |
| InstantDB          | `@instantdb/*` 1.0.67                                                                                                                | Apache-2.0                                                                                                        | Stores your data as triples in its own Postgres                                                                                                                                                     | `@instantdb/svelte` 1.0.67                                                                   | Store                                  |
| LiveStore          | 0.5.1                                                                                                                                | Apache-2.0                                                                                                        | None; client SQLite with event sourcing. Sync backends: Cloudflare, Electric, S2, custom                                                                                                            | **Effect-native** (peer `effect ^4.1.4`); `@livestore/svelte` 0.5.1; docs "work in progress" | Store becomes events                   |
| Jazz               | `jazz-tools` 2.0.0-beta.7                                                                                                            | MIT                                                                                                               | Owns its database (SQLite)                                                                                                                                                                          | Optional Svelte and Effect peers; beta                                                       | Store                                  |
| Triplit            | 1.0.50                                                                                                                               | **AGPL-3.0**                                                                                                      | Own database                                                                                                                                                                                        | —                                                                                            | Last repo push 19 Jan 2026; avoid      |
| Supabase Realtime  | `realtime-js` 2.120.0                                                                                                                | Server Apache-2.0                                                                                                 | Row-change events from Postgres, single-threaded, authorised per subscriber                                                                                                                         | Framework-free                                                                               | Nothing: you would still refetch       |

Reading the table (I): the engines that keep our Postgres (Zero, Electric, PowerSync) all demand logical replication, an extra service, and a different read path with a client-side replica. They would make Calendar and Mail awkward, since those are provider-owned, and would still need the HttpApi for writes and the CLI. The engines that own the data (Convex, Instant, Jazz) discard ADR-0003. LiveStore's Effect fit is the best of the group, but its event-sourced Store contradicts Drizzle tables and the Atlas/Sync authority rules. Electric and TanStack DB are the only "reads become live, writes unchanged" path, but TanStack DB is still a release candidate and Electric changed owner in 2026.

### 4. What "end-to-end" can honestly mean

- **OS-owned data (Tasks, Notes metadata, Sync status):** a change accepted by the API reaches open views in about a network round trip plus a refetch. Publish the key only after the durable commit.
- **Atlas files:** the web sees only what the hub has accepted (ADR-0004). A desktop edit is invisible until Sync commits it; the key fires then. Notes search freshness follows the index checkpoint, so publish a second key when the checkpoint advances.
- **Calendar:** push needs an HTTPS webhook with a valid certificate that Google can POST to, carries no data, can be dropped, and channels must be renewed by hand (V: Google Calendar push guide). That conflicts with ADR-0002, so Calendar stays polled (ADR-0014: about one minute while a view is leased). "Live" means "as fresh as the last provider poll".
- **Mail:** Gmail push goes through Cloud Pub/Sub and a pull subscription is supported, so no inbound port is needed (V: Gmail push guide). `watch` must be renewed at least every 7 days, notifications are rate-limited to one per second per user, and Google says they can be dropped, so polling stays as backup. This could cut Mail latency from about 60 s to seconds (I). It adds a Google Cloud resource and a renewal job; its cost and declarative setup were not checked.
- Every live view must still show stale or disconnected honestly (ADR-0014).

## What each option forces us to change

**B (recommended).**

- ADR-0007: change "polling rather than SSE" to "SSE hints with polling fallback", and drop the "no general live-data framework" line only if the owner agrees B is not one.
- ADR-0014:
  - allow a long-lived stream endpoint outside the 5 s query deadline;
  - cut the poll to a 30–60 s safety net;
  - require the stream client to send `X-OS-Request`;
  - define resync on reconnect.
- ADR-0003: one sentence confirming SSE lives inside HttpApi, and a note that `reactivity` is also unstable.
- README: `@os/core` gets a small Changes/Reactivity layer. Hosted deployment gets a Caddy check that SSE is not buffered (not verified here).
- ADR-0004, 0017, 0018, 0019: no change.

**E or F added later:** ADR-0018 gains a note on the second writer (E) or on `wal_level=logical`, slot monitoring and a disk rule (F). ADR-0017 needs nothing, since the slot is not data.

**Zero or Electric:** reopen ADR-0003 (read path, Svelte client), ADR-0007 (the polling decision), ADR-0014 (query ownership, drafts, deadlines), ADR-0018 (extra unit, logical replication, replica disk) and the README layout. Both also hand the browser a Postgres-shaped read API beside HttpApi.

**Convex or Instant:** supersede ADR-0003, ADR-0017 and ADR-0018, and rewrite the Module contract in the README.

**LiveStore:** supersede ADR-0003 and ADR-0004's Store assumptions.

## Ranking for this project

| Rank | Option                           | Developer experience | Elegance           | Lock-in | Operations      | Risk                                            |
| ---- | -------------------------------- | -------------------- | ------------------ | ------- | --------------- | ----------------------------------------------- |
| 1    | B: HttpApi SSE hint + Reactivity | Good                 | High               | None    | None            | Unstable Effect modules; hand-written reconnect |
| 2    | C on chosen views                | Good                 | High               | None    | None            | More server work per view                       |
| 3    | A: polling                       | Simplest             | Medium             | None    | None            | Not "live"                                      |
| 4    | Electric + TanStack DB           | Good                 | Medium             | Medium  | One service     | RC library, new owner                           |
| 5    | Zero                             | Good in React/Solid  | Medium             | Medium  | Two services    | No first-party Svelte                           |
| 6    | Convex self-hosted               | Best "Convex-like"   | High inside Convex | High    | Backend service | Discards the stack; FSL                         |
| 7    | LiveStore                        | Effect-native        | High but different | Medium  | Sync backend    | Docs unfinished, event model                    |

**Timing.** Choosing B can wait until the web app. Two things cannot wait (I). First, the Tasks Module must call `Reactivity.mutation` after each write and declare its `Keys`; forgetting later would fail silently. Second, the HttpApi contract should reserve the stream endpoint. Choosing any engine must happen before Tasks, because it fixes the Store and API shape.

## Open questions for the owner

1. Is "refetch within about a second, over SSE" enough, or do you want the server to push full results (variant C) from the start?
2. Is a 30–60 s polling safety net acceptable beside the stream?
3. Do you want Gmail pull-subscription push? It adds a Google Cloud Pub/Sub dependency; Calendar stays polled either way.
4. Should the web app wait for Effect UI to leave `unstable`, or stay on SvelteKit and TanStack Query? ADR-0021 was not in the reading list and was not read.
5. Do you accept that `reactivity` and `http-api` are unstable in 4.2, with weekly review as the control?

## Contradictions

- PowerSync licence: the service repo LICENSE is Apache-2.0, but a PowerSync blog post says "Functional Source License". The blog's date was not captured; the LICENSE file is the primary source.
- Electric's README badge says "1.0" while its alt text says "Beta".
- Convex docs say "open-source", but the LICENSE file is FSL-1.1-Apache-2.0 (V, 5 Dec 2026).
- The task wording says `@effect/ui`. In 4.2.0 it is `effect/ui`.

## Missing evidence

- No prototype was run. Line counts are my estimates.
- Not checked: Drizzle transaction/invalidation interaction; Caddy SSE buffering; Convex backend release number; PowerSync storage needs; InstantDB self-hosting; Pub/Sub cost; Triplit's current status.
- The HTTP/1.1 six-connection SSE limit comes from the September research and was not re-fetched.
- WAL retention risk (option F) is general Postgres knowledge, not fetched.
- Zero and Electric behaviour on Node 26 with Svelte 5 and Kit 3 is unverified.

## Sources

- Kept:
  - effect 4.2.0 source (https://unpkg.com/effect@4.2.0/src/…): Reactivity, AtomHttpApi, AtomRpc, SqlClient, HttpApiSchema/Endpoint, Sse, RpcServer/Client, EventLog, ui/Query, index files, package.json
  - `@effect/sql-pg` 4.2.0 `PgClient.ts` (https://unpkg.com/@effect/sql-pg@4.2.0/src/PgClient.ts)
  - Effect 4.2.0 release notes (https://github.com/Effect-TS/effect/releases)
  - GitHub `packages/atom` and `packages/ui` listings
  - npm registry `latest` for each engine and `convex-svelte`, `zero-svelte`, `@instantdb/svelte`, `@livestore/svelte`, `@tanstack/svelte-db`, `pg-logical-replication` 2.6.0
  - Zero docs: https://zero.rocicorp.dev/docs/deployment, https://zero.rocicorp.dev/docs/connecting-to-postgres
  - Convex LICENSE (https://github.com/get-convex/convex-backend/blob/main/LICENSE.md)
  - PowerSync service LICENSE and source-DB docs (https://docs.powersync.com/configuration/source-db/setup)
  - Electric and Jazz READMEs; Electric/Databricks announcement (https://electric.ax/blog/2026/08/11/electric-joining-databricks)
  - https://www.postgresql.org/docs/18/sql-notify.html
  - Gmail and Calendar push guides on developers.google.com
  - MDN EventSource constructor
  - Supabase Postgres Changes docs
  - The project ADRs and README listed in the task, plus `docs/research/convex-vs-postgres-live-updates.md`
- Rejected: SEO comparison blogs (kanopylabs) and anything not tied to a primary source.

## Next steps

Run a half-day probe of B on the stack probe branch. It should cover the Drizzle transaction commit hook, the fetch-SSE client with the `X-OS-Request` header, the Caddy buffering check, and reconnect and resync across an API restart.
