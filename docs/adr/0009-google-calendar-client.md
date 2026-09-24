---
status: accepted
---

# Google-authoritative Calendar with requested-range caching

Calendar is an OS interface to Google Calendar, not a replacement event backend. Use the same account connection model everywhere and cache only requested date ranges. The owner chose independently usable Modules over integrated event-to-work associations: **Calendar has no cross-Module Refs at v1**, superseding its earlier Project/Task/note reference direction. Tasks' separate exclusion of structured Refs is recorded in [ADR-0001](0001-module-boundaries.md).

## Authority and scope

- Google owns event content, recurrence, attendees, RSVP and reminder settings. Calendar owns connections, selected calendars and display preferences; provider caches are disposable, not a Store of independent event facts or a recovery archive.
- Connect any Google account through the same flow. Discover its subscribed calendars, then let the owner select which to ingest. Use one explicit connection per actual Google calendar ID; switching that connection invalidates permission-dependent cached data. Do not silently switch accounts after a failure. Distinct calendars' attendee copies remain distinct; visibility controls handle overlap, not an automatic cross-calendar merge.
- Access is conditional on Google permissions and organization policy. No account probes, ICS/CalDAV fallback adapter, self-hosted calendar server, or promise of school/work access. Calendar discovery is not discovery of every calendar that might theoretically be shareable.
- Blocks and routine are existing calendars, not special OS types. No inferred behavior from account category, calendar names or event titles. A Block is an ordinary work reservation, with no required Task or Project target. The owner's non-recurring category-Block and quiet-reminder conventions remain in the [working specification](../../Productivity%20System%20-%20Working%20Draft.md#7-calendar-and-time-blocks), not automatic enforcement.
- No Calendar Ref fields, association Store, inherited links, backlink queries or relinking machinery. Ordinary descriptions/URLs are provider content, not OS-managed associations. Showing Tasks beside events neither creates a relationship nor couples completion or dates.

## Owner-facing capabilities

Expose the same domain capability through the API and CLI before the web, following [ADR-0007](0007-headless-first-surfaces.md):

- Connect/disconnect accounts; discover/select calendars and inspect their access/freshness. Selection for ingestion and temporary visibility in a view are distinct. Event creation names an explicit writable destination; no destination inferred from titles or another account's access.
- Query events in an explicit date range, inspect event details, and search selected calendars within an explicit range. Return per-calendar coverage and freshness alongside results; a missing calendar is not an empty one.
- Create, edit and delete ordinary Google `default` events, including timed/all-day events, title, description, location, busy/free state, supported recurrence, attendees and per-event reminders. Preserve Google date-only values, exclusive ends, event/recurrence time zones and unfamiliar fields. Use the configured planning timezone for combined dated views rather than changing event authority or following device timezone implicitly.
- Edit a single recurring instance or the whole series. Google expands recurrence; no OS recurrence engine and no reuse of the Tasks cadence/occurrence rules. If a rule cannot be safely represented by the editor, preserve it or open Google rather than silently simplifying it.
- RSVP as the authorized attendee, respecting event-specific rights rather than equating a writable calendar with organizer authority. Preserve other attendees' state. Permission-restricted events may expose only busy time or redacted details; do not synthesize missing information.
- Use Google reminder defaults or supported per-event overrides; Google delivers notifications. Guest-affecting creation, edits and cancellations request updates to all guests, with the consequence explicit at submission. Ref editing is absent, and personal reminder changes do not intentionally send meeting updates. Do not promise notification delivery or completely silent writes.

**Google handoffs:** calendar moves, “this and following” series changes, specialist event editing (birthdays, from-Gmail, focus-time/out-of-office/working-location types), calendar creation/sharing/admin, calendar-wide default reminders and unsupported recurrence transformations. Show readable specialist events without flattening them into editable ordinary events. Preserve existing conference/attachment data; no new conference provisioning or attachment-management feature is implied.

Calendar actions use Google's scheduling, not an OS iMIP sender or a Mail prerequisite. [Calendar ↔ Mail coupling: remaining invitation affordances](https://github.com/chenxin-yan/os/issues/20#issuecomment-5804705000) confirms no added coupling at v1: RSVP stays in Calendar when the event is available there, otherwise the owner handles the invitation in Google. Mail does not parse invitations, import events or match messages to Calendar events.

## Requested-range cache, not synchronization of a full Store

Use bounded `events.list` reads with `singleEvents=true`, `timeMin` and `timeMax`; let Google return single events and expanded instances for the requested range. Search uses the provider query with its own range/query identity, never an incomplete cache presented as exhaustive search. Do not introduce `syncToken` ingestion, webhooks, a complete history mirror or a background recurrence materializer at v1.

- Scope cache results by the selected connection, actual calendar ID and complete query (range, timezone, search/filter inputs). Event mutation targets use the actual calendar ID and returned event ID, with connection provenance. `iCalUID` is not a universal mutation key; recurring instances share it. Use returned instance IDs, not a date/title heuristic.
- Fetch uncached ranges on demand. Refresh actively requested ranges about every minute under healthy conditions; coalesce identical provider reads across Surfaces. Explicit refresh and return/reconnect request fresh data subject to provider limits. Inactive ranges need no keep-alive polling. The Surface's approximately five-second OS polling interval must not become a Google request on every poll.
- Follow every pagination token, even after an empty page. Publish a completed result for that exact query only after all pages succeed. Keep the previous result visibly stale on partial fetch/failure, or report unavailable if none exists. Replacing a completed range may remove events from that range, but does not prove they were globally deleted: they may have moved outside it. Do not let an older in-flight read overwrite a newer mutation/refresh result.
- Successful local writes invalidate affected cached ranges and details; if scope is uncertain, invalidate the selected calendar's cached queries. Series changes must not leave sibling instances apparently current. Current event versions and provider-confirmed results take precedence over stale display snapshots.
- Keep last-known results visibly stale during temporary outages, quota backoff or reconnect-required failures. Stop provider writes until authorization is usable. Treat permission changes as changes in what may be displayed, not proof that Google deleted every event. Invalidate formerly more-privileged data on a confirmed access downgrade/removal; do not leak details beyond current rights. Explicit account disconnect removes local credentials and cached provider data, not remote events. Deselecting a calendar stops ingestion and discards its cache.
- Refresh the calendar list on discovery/reconnect and periodically during active use; an incremental CalendarList token alone does not report all ACL/read-only-field changes. Errors must distinguish quota/transient failure from a confirmed access loss. Approximately one-minute freshness is a target, not a Google SLA.

Caches may be evicted and re-fetched; they do not establish offline reopening, retained historical copies or an independent backup. [Surface runtime contract: request safety, query lifecycle and benchmark fixtures](https://github.com/chenxin-yan/os/issues/28) owns concrete request/cache bounds, active-query lifecycle and stale-response ordering across the selected runtime. This decision fixes provider semantics, not a second query framework.

## Write acknowledgement and safety

Use explicit Save and Google-confirmed outcomes. Narrow conditional writes must preserve fields the OS does not own/edit; arrays require particular care because PATCH replaces their contents. Compare the event ETag against the edit's base using `If-Match`; a `412` is a conflict requiring inspection, not permission to automatically rebase and overwrite.

Follow [ADR-0006](0006-agents-use-the-cli.md): never automatically retry an uncertain mutation. Return the concrete provider target and known outcome, retain the user's draft, and inspect Google before deliberately resubmitting. For inserts, retain one valid client-generated Google event ID for the intended create so a lost response can be investigated without generating another event identity. Matching current state is not proof of exactly-once guest notification delivery. No offline mutation queue or generic distributed transaction is introduced.

Deletion/RSVP must expose whether the action affects the organizer's event or the caller's participation; do not present removal as harmless local hiding. Google's trash is the provider recovery path where available, not an OS archive or a promised universal undo. Its eligibility and the API deletion path must be verified during implementation before claiming the recoverable-deletion requirement in ADR-0006 is satisfied. Restoration may require guest RSVPs again. No permanent-trash-clearing operation is in scope.

## OAuth and deployment boundary

Use Calendar API v3 with `calendar.calendarlist.readonly` and `calendar.events` scopes, subject to actual consent and resource permissions. Account connection uses a server-side OAuth authorization-code flow, offline access, bound/validated state and protected token storage. Browser-visible identifiers are not credentials; never put tokens in logs, committed config or public cache responses.

The authorization redirect returns through the enrolled user's browser to the private custom-domain HTTPS endpoint; it does not authorize public ingress or a separate OS login. [Deployment contract: private Railway ingress, capacity and portable exit](https://github.com/chenxin-yan/os/issues/22) must specify and verify OAuth app publishing/consent setup, the exact registered callback, private browser reachability, outbound token exchange, refresh/revocation behavior and secret recovery. Calendar-scoped External apps left in Google's Testing mode have seven-day refresh tokens; do not call that durable operation. Actual registration and account access remain unverified.

## Consequences and verification

The deliberate trade-off is a smaller client: historical dates require provider access, data can be stale, and Google remains necessary for advanced operations. A full local mirror, independent Calendar archive, Calendar Refs and a local scheduler are not deferred implementation tasks inside this v1 decision; they are excluded scope.

Implementation acceptance must exercise: account/calendar selection and least-privilege display; pagination failure without empty-calendar corruption; recurring exceptions and all-day/DST boundaries; stale response versus mutation ordering; guest/RSVP field preservation; ETag conflicts; lost create/update/delete responses without blind retries; confirmed revocation/disconnect cache handling; unknown event-field preservation; and provider deletion recovery limits. Real permission/notification behavior must be tested only with later authorized accounts, not assumed from mocks.

This is an owner-confirmed architecture decision, not implemented or runtime-verified Calendar software. The [research evidence](../research/google-calendar-contract.md) separates documented provider facts from the rejected heavier alternatives. Canonical resolution: [Calendar Module: Store and interop model](https://github.com/chenxin-yan/os/issues/10#issuecomment-5801909223).
