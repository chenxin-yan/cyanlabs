---
status: accepted
---

# Live views through change hints, not a sync engine

Open views update by themselves when any device, the CLI or an agent changes data. Each Module announces what changed after a committed write, the API streams those announcements to open clients, and the clients refetch. Postgres, Drizzle and the single HttpApi contract stay as they are. This replaces five-second polling as the main freshness mechanism in [ADR-0007](0007-headless-first-surfaces.md) and [ADR-0014](0014-surface-runtime.md); polling remains as the fallback. Decided in [Build order: first slice and Module sequence](https://github.com/chenxin-yan/cyanlabs/issues/39), from the [live-data re-check](../research/live-data-options.md).

The owner wanted end-to-end reactivity like Convex. Effect 4.2 has no automatic live query, but it has the parts for a small manual one, and every writer in this system is the one `cy-api` process, so in-process announcements see every change.

> **Update, 11 Dec 2026:** the owner looked at Elysia 2 with its author's Iris library and kept this plan ([brief](../research/elysia-iris-live-queries.md)). Iris is unreleased and closed, and using it as designed replaces Effect's HTTP layer. By its author's description it tracks changes in the application like this mechanism, deriving the keys this one names by hand. Look again if Iris is published as open source and works without Elysia; it could then replace only the hand-named keys.

## The mechanism

- **Announce.** After each durable commit, a Module publishes named change keys through Effect's `Reactivity` service. Keys are declared by the Module, not derived automatically. Announcements fire only after the commit, never on rollback.
- **Stream.** One ordinary HttpApi endpoint streams the keys as typed server-sent events. It is not a second contract: no Effect RPC and no WebSocket.
- **Refetch.** A client that receives a key refetches the views that declared it. After a connect or reconnect it refetches everything active, so a missed event cannot leave a view stale.
- **Fallback.** While the stream is connected, polling drops to a slow safety net of roughly 30 to 60 seconds. While it is not, ADR-0014's five-second polling applies unchanged. Views still show stale and disconnected states honestly.

## Rules that follow

- Every Module announces its changes from its first slice, starting with Tasks. A forgotten announcement fails silently until the safety poll, so each Module's tests must cover it.
- The stream and the refetching are built with the web app. The CLI ignores the stream.
- The stream request carries the `X-Cy-Request` header like every API request, so the client reads it with `fetch`, not the browser's `EventSource`, and owns its reconnect loop.
- Use Postgres `LISTEN`/`NOTIFY` only if a second writing process ever appears.
- Pushing full results over the stream, instead of a hint, is allowed later for a single view whose refetch cost is measured to matter.

## What "live" cannot mean

Calendar and Mail belong to Google and are polled, so their views are as fresh as the last provider check. Atlas content becomes visible when the Sync hub accepts it, and Notes queries when the index has processed it. Gmail's pull-based push feed could shorten Mail's delay later; it is not selected.

## Alternatives

- **A sync engine** was rejected. Convex replaces the Store and the backend model and is source-available, not open source. Zero, ElectricSQL and PowerSync keep Postgres but add a service, logical replication, a second read path and a browser-side copy. LiveStore fits Effect best but turns the Store into an event log.
- **Automatic dependency tracking** is what this gives up. For one user and five Modules, hand-named keys are an acceptable price for keeping the stack.

## Not verified

Nothing was built. Effect's `reactivity` and `http-api` modules exist in 4.2.0 and are marked unstable. Slice 1 must show that announcements fire only after a real commit when writes go through Drizzle. The web slice must show that Caddy does not buffer the stream and that views resynchronise across an API restart.
