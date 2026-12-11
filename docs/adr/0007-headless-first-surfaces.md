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

## Shared navigation

Use a desktop sidebar for Tasks, Calendar, Mail, Notes and Sync. The **Cy** name/logo is the home link to Today's content; do not add a Today/Home sidebar entry or a separate dashboard destination. On phones, a menu button opens the same sidebar and Cy remains the home link. Project folders stay under Notes, not another top-level destination.

The owner accepted this structure in [Prototype: web navigation and desktop/phone composition](https://github.com/chenxin-yan/cyanlabs/issues/36), but rejected the proposed visual designs for a separate design pass. The trial was desktop-only; the phone menu was chosen in conversation, not verified on a real phone. Disposable variant A was revised to demonstrate Cy-as-home and the Module-only sidebar; no production Surface was implemented.

## Visual direction

[Prototype: Today and Notes layouts within the sidebar shell](https://github.com/chenxin-yan/cyanlabs/issues/37) selected a calm Linear/Things-style direction (prototype "Focus"): the sidebar sits on a secondary pane, with page content in one inset panel. Today shows Tasks beside a narrow schedule; Notes shows a file list beside the document, with Atlas folders opened on demand. Capture and a Sync attention summary stay at the foot of the sidebar. Detailed Notes composition and other Module screens are settled during implementation, within the existing behavior/safety contracts.

- **Color:** [Catppuccin](https://github.com/catppuccin/catppuccin/blob/main/docs/style-guide.md) Latte for light mode and Mocha for dark mode. Follow the device setting, with a Light/Dark/System override. Use the style guide's roles: Base panes, Mantle secondary panes, Surface elements, Blue links and primary actions, Yellow warnings, Red errors, Green success. Lavender is the accent for fills only (selection, checked controls, Blocks), never text, because Latte Lavender falls below 3:1 on Base. Deviate only for legibility: Latte muted copy uses Subtext 1, and warning text is Yellow darkened toward Text.
- **Type:** [Figtree](https://github.com/erikdkennedy/figtree) for all interface text, including dates, times and counts, which align with `tabular-nums`. [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) only for text written as Markdown or code: note bodies, source mode, Note capture text and code. Note titles and Mail bodies use Figtree. Interface weight is heavier than regular (body 450, titles and controls about 520, headings about 650) for readability on light themes. Both fonts are OFL-1.1 and self-hosted, never loaded from another origin.
- **Components:** Svelte with [Bits UI](https://bits-ui.com) headless primitives, styled through their `data-*` state attributes. No additional component kit.

Monospace note bodies are a preference, not a Vim requirement: CodeMirror 6 Vim keybindings (`@replit/codemirror-vim`) measure per-character positions and work with proportional fonts. Typography evidence is in [monospace versus hybrid UI typography](../research/monospace-vs-hybrid-ui-typography.md). The owner trialled this on desktop only; phone, IME and real device font rendering remain unverified.

## Reads and freshness

Use the request-scoped SSR/hydration and single TanStack Svelte Query cache ownership established in [ADR-0003](0003-tech-stack.md). Relevant active views refresh approximately every five seconds and on return/reconnect. Successful local mutations refresh affected views. Do not poll inactive pages merely to keep an unused cache current, and never replace an unsent draft with a refreshed server value.

The interval applies after Cy has ingested a change and made it queryable; Mail/Calendar ingestion and Notes index freshness are separate Module contracts. Polling is not a guarantee that provider changes appear within five seconds or that background/suspended browsers keep refreshing on schedule. Keep loaded data visibly stale when disconnected. If one Module is unavailable, keep working sections usable, mark unavailable/stale sections and provide retry; missing Calendar results must not look like an empty calendar.

[ADR-0014](0014-surface-runtime.md) specifies query identity, invalidation coverage, in-flight read/retry ownership, response-version handling and concrete measurement fixtures. These are accepted contracts, not implemented or verified behavior.

## Editing, drafts and offline boundary

- Provide rich-text Markdown editing while keeping ordinary Atlas Markdown files. [ADR-0016](0016-notes-editor-fidelity.md) selects source-backed CodeMirror live preview, untouched-byte preservation for lossless UTF-8, source fallback and draft-safe autosave. Desktop prototype acceptance does not establish real phone/IME or production integration behavior.
- Autosave note bodies through the API while connected, with revision checks. Preserve the local draft and stop conflicting saves rather than silently overwriting a newer revision. The Notes consistency decision owns accepted-file versus indexed acknowledgement and uncertain outcomes; the editor must consume that contract.
- Recover unsent capture text, note edits and mail composition locally on the same device until accepted or explicitly discarded. Capture and mail require explicit Create/Send; Task/Event forms use explicit Save. Provider-side Mail draft policy remains with Mail.
- Locally retained text is a draft, not an accepted change or automatically replayable mutation queue. After reconnect, reconcile against current state before submitting a saved draft. File uploads must be reselected rather than promised durable offline recovery.
- Already-loaded content may remain visible offline, but there is no promised offline reopening, offline dataset or queued-write mode. Local draft recovery does not imply a fully offline web app. Desktop Atlas replicas retain their separately accepted offline behavior.
- Do not automatically retry uncertain mutations, including autosaves. A lost response is not proof of rejection. Preserve the draft and establish current state before deliberately submitting again; do not label an unacknowledged write as saved. Discrete actions show pending status rather than pretending server confirmation has happened.

## Performance targets

These are approved production acceptance targets, not measurements. Measure the 95th percentile on recorded desktop and phone reference profiles:

| Operation                    | Desktop |   Phone |
| ---------------------------- | ------: | ------: |
| Useful initial content       |    ≤2 s |    ≤3 s |
| Navigation to useful content | ≤500 ms | ≤800 ms |
| Local interaction feedback   | ≤100 ms | ≤200 ms |
| Confirmed Cy-local mutation  |    ≤1 s |  ≤1.5 s |

Provider completion is separate. [ADR-0014](0014-surface-runtime.md#small-reproducible-acceptance-check) defines representative datasets, network/cache conditions, timing boundaries and sample collection on the owner's actual devices, whose hardware/browser versions are recorded when measuring. Exact stack compatibility belongs to the existing stack verification task; real private ingress and capacity belong to Deployment contract. No benchmark project or verified latency claim is implied.

## Request safety

Preserve [ADR-0002](0002-hosting-and-access.md): Tailscale-only custom-domain HTTPS, no separate Cy login, no public bypass, browser-origin/CSRF protection and no trust in caller-supplied proxy identity. [ADR-0014](0014-surface-runtime.md#private-origin-admission) makes browser and non-browser admission rules concrete without inventing a new public access model; deployment still must verify them. Private device access alone does not make arbitrary websites trustworthy.

## Considered alternatives

- **Convex:** its reactive query-dependency tracking is useful, but adopting it changes the persistence/function model and subscription integration rather than replacing Postgres behind unchanged HTTP snapshots. Private deployment, exact runtime integration and costs were not verified. The owner chose the smaller polling path; ADR-0003 is not reopened. See the [primary-source comparison](../research/convex-vs-postgres-live-updates.md).
- **SSE/WebSocket invalidation:** possible if a future measured requirement justifies it, but unnecessary for the selected five-second active-view refresh. Do not build a general live-data framework at v1. **Superseded by [ADR-0024](0024-live-views-through-change-hints.md):** the owner later chose change hints over server-sent events, with polling as the fallback.
- **Dedicated planning software:** rejected in favor of reusable Tasks and Calendar pieces and owner-directed procedures. This does not remove the previously accepted Task/Calendar domain models.

## Decision record

[Surfaces: web, CLI, API scope and composition at v1](https://github.com/chenxin-yan/cyanlabs/issues/15). Owner-confirmed planning decision only; no production Surface, runtime behavior or performance guarantee was implemented or verified.
