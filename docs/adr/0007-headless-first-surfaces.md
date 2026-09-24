---
status: accepted
---

# Headless-first Surfaces with polling and draft-safe editing

Build complete owner-facing domain capability through the HTTP API and CLI before building the web Surface. Then provide everyday web coverage on desktop and phone. Keep the accepted Postgres/Effect HttpApi stack and use active-view polling rather than adopting Convex or building a general WebSocket abstraction. The owner wants usable Tasks and Calendar pieces, not software prescribing their planning routine.

## Scope and composition

- The CLI exposes owner-facing domain queries, mutations and Workflows with readable and JSON output. No interactive terminal dashboard or editor. Its machine, version and mutation-uncertainty contract remains [ADR-0006](0006-agents-use-the-cli.md).
- The web supports everyday work in Tasks, Calendar, Mail, Notes and Sync, including Notes editing, Project folder navigation through Notes, and Sync status/conflict handling. Operational administration may remain CLI-only. Individual Module decisions still define their detailed capabilities and provider limitations; this decision does not invent missing Mail/Calendar operations.
- Today is the home view. Alongside today's Calendar events and Blocks, show unfinished Tasks/Occurrences planned today, due today or overdue by either date, across all homes. Show each Task/Occurrence once, distinguish planned dates from deadlines, and separate overdue work. Use the existing planning timezone. Undated selections stay in their lists rather than automatically joining Today.
- Today/Upcoming may compose dated Tasks and Calendar reservations without copying ownership. Keep usable Tasks lists, Calendar views and Project navigation; do not build a dedicated weekly-planning workspace, wizard or review engine. The owner's manual procedure remains in the [working specification](../../Productivity%20System%20-%20Working%20Draft.md#8-daily-weekly-and-month-rollover-workflows), not enforced by the Surface. No automatic rollover, inferred Blocks, coupled completion or Task reminders.
- Quick capture explicitly chooses Task, note or file. Default to a Task in Tasks Inbox, including URLs; notes/files use Atlas `+ inbox/` unless the owner selects a known destination. No inferred classification. Phone share-sheet/Shortcuts integration remains a separate capture decision.
- Search within Modules. No global search index or cross-Module ranking at v1.

The headless-first constraint precedes web implementation, not Module design. It does not settle the remaining Module build sequence or authorize live migration/cutover.

## Reads and freshness

Use the request-scoped SSR/hydration and single TanStack Svelte Query cache ownership established in [ADR-0003](0003-tech-stack.md). Relevant active views refresh approximately every five seconds and on return/reconnect. Successful local mutations refresh affected views. Do not poll inactive pages merely to keep an unused cache current, and never replace an unsent draft with a refreshed server value.

The interval applies after the OS has ingested a change and made it queryable; Mail/Calendar ingestion and Notes index freshness are separate Module contracts. Polling is not a guarantee that provider changes appear within five seconds or that background/suspended browsers keep refreshing on schedule. Keep loaded data visibly stale when disconnected. If one Module is unavailable, keep working sections usable, mark unavailable/stale sections and provide retry; missing Calendar results must not look like an empty calendar.

[Surface runtime contract: request safety, query lifecycle and benchmark fixtures](https://github.com/chenxin-yan/os/issues/28) must specify query identity, invalidation coverage, in-flight read/retry ownership, response-version handling and concrete measurement fixtures. These are not implemented or silently settled by choosing a polling interval.

## Editing, drafts and offline boundary

- Provide rich-text Markdown editing while keeping ordinary Atlas Markdown files. Select the editor and accepted round-trip behavior through [Prototype: rich-text Markdown fidelity and draft-safe autosave](https://github.com/chenxin-yan/os/issues/27); no editor library or lossy conversion policy is selected here.
- Autosave note bodies through the API while connected, with revision checks. Preserve the local draft and stop conflicting saves rather than silently overwriting a newer revision. The Notes consistency decision owns accepted-file versus indexed acknowledgement and uncertain outcomes; the editor must consume that contract.
- Recover unsent capture text, note edits and mail composition locally on the same device until accepted or explicitly discarded. Capture and mail require explicit Create/Send; Task/Event forms use explicit Save. Provider-side Mail draft policy remains with Mail.
- Locally retained text is a draft, not an accepted change or automatically replayable mutation queue. After reconnect, reconcile against current state before submitting a saved draft. File uploads must be reselected rather than promised durable offline recovery.
- Already-loaded content may remain visible offline, but there is no promised offline reopening, offline dataset or queued-write mode. Local draft recovery does not imply a fully offline web app. Desktop Atlas replicas retain their separately accepted offline behavior.
- Do not automatically retry uncertain mutations, including autosaves. A lost response is not proof of rejection. Preserve the draft and establish current state before deliberately submitting again; do not label an unacknowledged write as saved. Discrete actions show pending status rather than pretending server confirmation has happened.

## Performance targets

These are approved production acceptance targets, not measurements. Measure the 95th percentile on recorded desktop and phone reference profiles:

| Operation | Desktop | Phone |
|---|---:|---:|
| Useful initial content | ≤2 s | ≤3 s |
| Navigation to useful content | ≤500 ms | ≤800 ms |
| Local interaction feedback | ≤100 ms | ≤200 ms |
| Confirmed OS-local mutation | ≤1 s | ≤1.5 s |

Provider completion is separate. The runtime-contract follow-up must define devices/browser versions, network and cache conditions, representative datasets, start/end markers and how samples are collected before these become reproducible pass/fail checks. Exact stack compatibility belongs to the existing stack verification task; real private ingress and capacity belong to Deployment contract. No benchmark project or verified latency claim is implied.

## Request safety

Preserve [ADR-0002](0002-hosting-and-access.md): Tailscale-only custom-domain HTTPS, no separate OS login, no public bypass, browser-origin/CSRF protection and no trust in caller-supplied proxy identity. The follow-up runtime contract must make browser and non-browser admission rules concrete and testable without inventing a new public access model. Private device access alone does not make arbitrary websites trustworthy.

## Considered alternatives

- **Convex:** its reactive query-dependency tracking is useful, but adopting it changes the persistence/function model and subscription integration rather than replacing Postgres behind unchanged HTTP snapshots. Private deployment, exact runtime integration and costs were not verified. The owner chose the smaller polling path; ADR-0003 is not reopened. See the [primary-source comparison](../research/convex-vs-postgres-live-updates.md).
- **SSE/WebSocket invalidation:** possible if a future measured requirement justifies it, but unnecessary for the selected five-second active-view refresh. Do not build a general live-data framework at v1.
- **Dedicated planning software:** rejected in favor of reusable Tasks and Calendar pieces and owner-directed procedures. This does not remove the previously accepted Task/Calendar domain models.

## Decision record

[Surfaces: web, CLI, API scope and composition at v1](https://github.com/chenxin-yan/os/issues/15). Owner-confirmed planning decision only; no production Surface, runtime behavior or performance guarantee was implemented or verified.
