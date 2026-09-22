---
ticket: 9
title: "Research: calendar interop options (Google API vs self-hosted CalDAV)"
date: 2026-09-22
status: done
sources_checked: 2026-09-22 (doc revision dates noted inline)
---

# Calendar interop: Google Calendar API vs self-hosted CalDAV vs Google CalDAV

## Question

For a calendar that must interoperate with other people (invites, shared calendars, free/busy), what are the real options for a self-written client in a single-user personal OS (Bun + Effect.ts, Pi/VPS, autonomy-first, open-source only where building is infeasible)?

## Summary

- Cross-organisation calendar interop in practice is **email (iMIP)**: `text/calendar; method=REQUEST|REPLY|CANCEL` MIME parts. RFC 6638 CalDAV scheduling only covers users on the *same* server and defers to iMIP for outsiders. Cross-org free/busy does not exist in any of the three options (Google's own CalDAV endpoint refuses `free-busy` lookups).
- **(a) Google API v3** is the only option with a zero-code closed loop (invite → RSVP → organizer copy updated), because Google is both store and mail relay for its users. Cost: Google owns the store; OAuth for a personal app is workable only by publishing an *unverified* production app (7-day token expiry otherwise); push needs a public CA-signed HTTPS webhook with manual channel renewal; per-day request billing is coming in 2026.
- **(b) Self-hosted CalDAV**: Radicale has no scheduling at all. Baikal (sabre/dav) does RFC 6638 + *outbound* iMIP but has no inbound mail path. Nextcloud does inbound iMIP and that is exactly where it breaks against Outlook (missing `LAST-MODIFIED`, stripped `ORGANIZER`, base64 parts).
- **(c) Google's CalDAV endpoint** is the worst of both: Google-owned store plus a crippled protocol (no `MKCALENDAR`, no ACL/sharing, no free-busy, no VTODO, empty inbox), OAuth still required.
- iPhone: any CalDAV server with Basic/Digest auth plugs into Settings → Calendar → Add Other Account → CalDAV; Google CalDAV also works via Apple Calendar.
- **Recommendation**: self-hosted CalDAV store (Baikal as the "infeasible-to-build-now" exception) + own Bun code for CalDAV sync and **inbound iMIP processing in the mail module we already own**. iCalendar is the native storage format, so exit cost is zero.

## Findings

### (a) Google Calendar as the Store, self-written client on Calendar API v3

**Auth / OAuth for a personal app**
- External user type + publishing status *Testing*: max 100 listed test users; every authorization (incl. refresh token) **expires 7 days after consent**; only exception is openid/email/profile-only scopes. [Manage App Audience](https://support.google.com/cloud/answer/15549945) · [OAuth2 overview "Refresh token expiration" (rev. 2026-05-26)](https://developers.google.com/identity/protocols/oauth2#expiration)
- Escape for a personal app: **Publish app** → *In production* without verification. Unverified apps requesting sensitive scopes (Calendar is sensitive) show the "Unverified app" warning screen and are capped at **100 new users over the project's lifetime**, but the 7-day expiry no longer applies. Verification (homepage + privacy policy on a verified domain, scope justification) is only needed to remove the warning / lift the cap. [Manage App Audience → Publishing status, OAuth user cap](https://support.google.com/cloud/answer/15549945) · [Scope categories](https://developers.google.com/workspace/guides/configure-oauth-consent) · [OAuth app branding requirements](https://support.google.com/cloud/answer/10311615)
- *Internal* user type (no cap, no warning) requires a Google Cloud Organization = Workspace account, not consumer Gmail. [Manage App Audience → User Type](https://support.google.com/cloud/answer/15549945)
- 100 live refresh tokens per Google Account per client ID (oldest silently invalidated); a refresh token unused for 6 months dies. [OAuth2 overview](https://developers.google.com/identity/protocols/oauth2#expiration)

**Quotas**
- 10,000 requests/min/project, 600 requests/min/user/project, sliding window; 403/429 `usageLimits` on overrun. [Usage limits (rev. 2026-09-11)](https://developers.google.com/workspace/calendar/api/guides/quota)
- New *daily billing threshold*: 1,000,000 requests/day/project; exceeding it is "planned to incur charges … later in 2026"; cannot be raised. [Usage limits](https://developers.google.com/workspace/calendar/api/guides/quota#daily_billing_threshold)
- Unspecified "operational limits" (e.g. rapid writes to one calendar) may throttle at any time. [Usage limits](https://developers.google.com/workspace/calendar/api/guides/quota)
- Inference: none of these bind a single user; the risk is policy drift (billing model, verification rules), not volume.

**Push notifications (`watch`)**
- Supported for Acl, CalendarList, Events, Settings. Webhook must be public HTTPS with a CA-signed cert (self-signed rejected). Channels expire and "there's no automatic way to renew" — re-`watch` before expiry with a new id. Notifications carry **no body**; you re-fetch (sync token) to learn what changed. [Push notifications (rev. 2026-09-11)](https://developers.google.com/workspace/calendar/api/guides/push)
- Inference: a Pi behind NAT needs a public HTTPS endpoint (tunnel/VPS) or must poll (which the quota doc calls an anti-pattern).

**Recurrence editing**
- Series = one event with `recurrence: [...]` (RFC 5545 RRULE/EXRULE/RDATE/EXDATE lines; DTSTART/DTEND not allowed there; `start.timeZone` required for recurring). `events.list` returns masters + exceptions only unless `singleEvents=true`; `events.instances` expands. An instance is identified by `recurringEventId` + `originalStartTime`; editing/cancelling one instance = `PUT` on the instance id (creates an exception). [Recurring events guide (rev. 2026-09-17)](https://developers.google.com/workspace/calendar/api/guides/recurringevents) · [events.insert reference (rev. 2026-07-07)](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert)
- No documented "this and following" primitive — inference: the client must truncate the master's `UNTIL` and insert a new series itself.

**Invites / attendees**
- `attendees[].email` (RFC 5322 address) + `responseStatus` (`needsAction|declined|tentative|accepted`); Google delivers the invite and tracks RSVP. `sendUpdates=all|externalOnly|none` controls notification email (default `none`, "some emails might still be sent"). Guest permissions `guestsCanInviteOthers/Modify/SeeOtherGuests`; `extendedProperties.shared` propagates to attendees' copies. [events.insert reference](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert)
- Inviting someone "puts a copy of that event on their calendar"; invitee can accept/reject and lightly modify their copy. [Calendar sharing concepts (rev. 2026-09-03)](https://developers.google.com/workspace/calendar/api/concepts/sharing)
- Inference: the only option of the three where invite → RSVP → organizer-update is fully closed-loop with zero code, because Google is simultaneously the store and the mail sender/receiver for Google users; for non-Google attendees Google itself falls back to iMIP email.

**Calendar sharing / free-busy**
- ACL roles `none|freeBusyReader|reader|writerWithoutPrivateAccess|writer|owner`; grantees: user, group, domain, public; ≤6,000 ACLs per calendar. `freeBusy.query` works for calendars you have ≥`freeBusyReader` on. [Calendar sharing concepts](https://developers.google.com/workspace/calendar/api/concepts/sharing)
- Inference: sharing and free/busy work only among Google accounts — no cross-provider path.

**Lock-in / exit**
- Whole-account export = `.zip` of `.ics` from the web UI only (not the mobile app); per-calendar `.ics` export needs "Make changes and manage sharing"; Workspace admins can disable export. [Export events from Google Calendar](https://support.google.com/calendar/answer/37111)
- Inference: via API you can dump everything with `events.list` (JSON, not iCalendar) and `iCalUID` is exposed, so identity survives; but you serialise to RFC 5545 yourself and attendee RSVP state becomes dead data once the store moves.

### (b) Self-hosted CalDAV + scheduling (RFC 6638 / iTIP 5546 / iMIP 6047)

**What the specs actually give you**
- RFC 6638 = "implicit scheduling": the server sends/processes iTIP on PUT/DELETE; it "only addresses how scheduling occurs with users on a single system", and is merely "compatible with" servers relaying to external users via iMIP. Countering, delegating, forwarding and organizer replacement are out of scope. [RFC 6638 §1](https://www.rfc-editor.org/rfc/rfc6638)
- iMIP = iTIP over SMTP: MIME part `Content-Type: text/calendar; method=REQUEST|REPLY|CANCEL…; charset=UTF-8`, `ORGANIZER`/`ATTENDEE` MUST be `mailto:` URIs, the relevant party "MUST be ascertained by opening the text/calendar MIME body part" (not From/Reply-To); receivers MUST handle `text/calendar` inside `multipart/*` and any transfer encoding (base64/QP). Authentication "MUST" be S/MIME — in practice nobody signs, so authorization is by matching `ORGANIZER`/`ATTENDEE` to known UIDs. [RFC 6047 §2.3–2.5, §3](https://www.rfc-editor.org/rfc/rfc6047.html)

**Radicale**
- No server-side scheduling: no RFC 6638, no iMIP. Feature request opened 2025-12-26, labelled `feature` + `need:support`; maintainer: "major and potential complex extension", "e-mail handling is not that easy". Suggested workaround: shared collections. [Kozea/Radicale#1945](https://github.com/Kozea/Radicale/issues/1945)
- Inference: fine as a dumb CalDAV store for iOS sync; disqualified if the server is expected to do any invite work.

**sabre/dav (engine under Baikal and Nextcloud)**
- RFC 6638 since 2.1.0: detects `ORGANIZER`=current user + `ATTENDEE`s on PUT and delivers invites, sends `CANCEL` on delete, and on attendee `PARTSTAT` change updates the organizer's copy. Local delivery with the PDO backend; external users via optional `IMipPlugin` (RFC 6047) which "generates very plain and arguably ugly emails" and uses PHP `mail()` — subclassing recommended. Free-busy for local users; availability (working hours) since 3.1. Gaps: no VTODO scheduling, no `Schedule-Tag`. "Very widely supported by clients". [sabre/dav CalDAV Scheduling](https://sabre.io/dav/scheduling/)

**Baikal**
- Wires up exactly: `Schedule\Plugin`, `DAV\Sharing\Plugin`, `CalDAV\SharingPlugin`, `ICSExportPlugin`, `Sync\Plugin` (RFC 6578), and `IMipPlugin` **only if** `system.invite_from` is set in `baikal.yaml`. Auth Basic/Digest/Apache. No inbound-mail component anywhere. [Baikal `Core/Server.php` (master)](https://github.com/sabre-io/Baikal/blob/master/Core/Frameworks/Baikal/Core/Server.php)
- Inference: Baikal iMIP is **outbound only**. Google/Outlook attendees' replies land in your mailbox as `text/calendar; method=REPLY` and nothing applies them; incoming invites from others likewise stay in mail. Whatever reads your IMAP must do that work. `ICSExportPlugin` = one-URL `.ics` export per calendar → exit path is native.

**Nextcloud (server `apps/dav` + Mail app)**
- Nextcloud subclasses sabre's `IMipPlugin` and the Mail app processes inbound iMIP (`IMipMessageJob`, `imip_processed`). Documented breakage by Nextcloud devs (Feb 2025, still open, "1. to develop"): accepting an **Outlook** invite via Nextcloud Mail sends **no REPLY** because Outlook omits `LAST-MODIFIED` and `EventComparisonService` treats the change as insignificant; Google invites work because they carry `LAST-MODIFIED`. Outlook.com invites also "do not get discovered properly" (base64-encoded `text/calendar` part). Code "doesn't handle multiple attendees properly". [nextcloud/server#50665](https://github.com/nextcloud/server/issues/50665)
- Community report (Mar 2026, NC32): Exchange/Outlook strips `ORGANIZER` from iMIP replies → `CalendarImpl.php` discards incoming acceptances. [help.nextcloud.com thread](https://help.nextcloud.com/t/exchange-outlook-strips-organizer-from-imip-replies-causing-calendarimpl-php-to-discard-all-incoming-acceptances/241674) *(title-level claim; post bodies not retrievable at check time)*
- Inference: this is the empirical shape of "what breaks" for any self-hosted inbound iMIP: Outlook/Exchange deviations (missing `LAST-MODIFIED`/`ORGANIZER`, base64, Windows TZIDs), multi-attendee handling, and duplicate PUTs. Whoever owns the inbound parser owns these fixes.

**DAVx⁵ (Android CalDAV client — reference for what a client must/needn't do)**
- Maps `ATTENDEE`/`ORGANIZER` to Android rows; "the server may send invitations … DAVx⁵ doesn't send invitation emails on its own." Conflicts: **server always wins**, no user prompt. Uses `If-Match`/`If-Schedule-Tag-Match`, `PUT If-None-Match: *` for new resources, RFC 6578 `sync-collection` when available, falls back to `calendar-query` + `calendar-multiget`. Maps Windows TZIDs → IANA. [DAVx⁵ manual §7](https://manual.davx5.com/technical_information.html)
- Inference: this is the minimal CalDAV client algorithm to copy for the Bun client (~PROPFIND caps, sync-token loop, multiget, ETag-guarded PUT/DELETE).

### (c) Google's CalDAV endpoint

- `https://apidata.googleusercontent.com/caldav/v2/CALENDAR_ID/{user|events}`; OAuth 2.0 over HTTPS only (Basic auth → 401); same quotas as Calendar API. [CalDAV API Developer's Guide (rev. 2026-09-03)](https://developers.google.com/workspace/calendar/caldav/v2/guide)
- Documented gaps: no `MKCALENDAR` (cannot create calendars), no `LOCK/UNLOCK/COPY/MOVE/MKCOL`, no `If*` except `If-Match`, no arbitrary WebDAV props, **no WebDAV ACL (RFC 3744)** → no sharing management; no `free-busy-query` REPORT; no `VTODO`/`VJOURNAL`; RFC 6638: "trivial inbox, always empty", invitations land directly in the events collection, **no free-busy lookup**; RFC 6578 sync-collection is *mandatory* after initial sync; calendar-proxy props fail for iOS UA. "Works correctly for many clients, including Apple Calendar." [Same guide](https://developers.google.com/workspace/calendar/caldav/v2/guide)
- Inference: same OAuth burden as (a), same store lock-in, strictly less capability. Only sensible use: pointing Apple Calendar at a Google account.

### iPhone system-calendar integration

- Settings → Apps → Calendar → Calendar Accounts → Add Account → **Add Other Account → CalDAV account** (server + credentials); `.ics` subscriptions via "Add Subscribed Calendar". Accounts without push fall back to a Fetch schedule. Google/iCloud/Exchange are separate first-party account types. [Apple: Change your Calendar settings on iPhone](https://support.apple.com/guide/iphone/change-calendar-settings-iphc37be2016/ios) · [Set up mail, contacts, and calendar accounts](https://support.apple.com/guide/iphone/set-up-mail-contacts-and-calendar-accounts-ipha0d932e96/ios)
- Inference: (b) works with Basic/Digest over HTTPS out of the box; (a)/(c) via the built-in Google account type. A self-written server would need to pass Apple's principal discovery (`current-user-principal`, `calendar-home-set`) — Baikal/Radicale already do.

## Comparison table

| Dimension | (a) Google API v3 store | (b) Self-hosted CalDAV (Baikal) | (b′) Radicale | (c) Google CalDAV endpoint |
|---|---|---|---|---|
| Who owns the store | Google | You | You | Google |
| Auth friction | OAuth; publish unverified prod app or 7-day tokens [src](https://support.google.com/cloud/answer/15549945) | Basic/Digest [src](https://github.com/sabre-io/Baikal/blob/master/Core/Frameworks/Baikal/Core/Server.php) | Basic | OAuth, HTTPS only [src](https://developers.google.com/workspace/calendar/caldav/v2/guide) |
| Send invites to Google/Outlook users | Yes, `attendees[]`+`sendUpdates` [src](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert) | Yes, outbound iMIP if `invite_from` set [src](https://sabre.io/dav/scheduling/) | No [src](https://github.com/Kozea/Radicale/issues/1945) | Attendees in VEVENT; delivery undocumented |
| Receive their RSVPs into the event | Automatic | **No** — must parse `method=REPLY` mail yourself | No | Google-side automatic |
| Receive invites from them | Automatic (Google mailbox) | Mail only — must parse `method=REQUEST` yourself | Mail only | Google-side automatic |
| Free/busy | Only among Google accounts (`freeBusy.query`) [src](https://developers.google.com/workspace/calendar/api/concepts/sharing) | Only among local users [src](https://sabre.io/dav/scheduling/) | No | **No** [src](https://developers.google.com/workspace/calendar/caldav/v2/guide) |
| Shared calendars | ACL roles, Google users only | sabre sharing plugin, local users | Rights file | **No ACL** |
| Recurrence editing | RRULE strings; per-instance PUT; no "this-and-following" [src](https://developers.google.com/workspace/calendar/api/guides/recurringevents) | Raw RFC 5545 (you own RRULE/RECURRENCE-ID) | Raw RFC 5545 | Raw RFC 5545 |
| Change feed | `watch` webhook (public CA HTTPS, manual renew, no body) [src](https://developers.google.com/workspace/calendar/api/guides/push) | RFC 6578 sync-token polling | sync-token polling | sync-token (mandatory) |
| iPhone | Built-in Google account | CalDAV account | CalDAV account | Built-in Google account |
| Exit / export | Web-UI `.ics` zip or API JSON [src](https://support.google.com/calendar/answer/37111) | `.ics` is the storage; `ICSExportPlugin` | `.ics` files on disk | Whatever Google exposes |
| Known breakage | Policy drift: verification, 2026 billing | Outlook iMIP quirks land on *you* (see Nextcloud) | — | Crippled spec subset |
| Code you write | OAuth + token store, webhook/tunnel, sync tokens, JSON↔model | CalDAV client (DAVx⁵-style) + inbound iMIP parser + iCal model | same, minus scheduling | CalDAV client + OAuth |

## Recommendation under the autonomy rule

1. **Store: self-hosted CalDAV. Adopt Baikal** (sabre/dav) as the one open-source exception: a spec-complete RFC 4791 + 6578 + 6638 server with Apple-compatible discovery is the "infeasible now" piece; Baikal is ~PHP + SQLite, runs on a Pi, gives iPhone sync, RFC 6638 for local users, outbound iMIP, and one-URL `.ics` export. Radicale is rejected because it has zero scheduling and the maintainers flagged it as out of scope; Nextcloud is rejected as heavy and because its inbound iMIP is precisely the fragile part.
2. **Own code (Bun/Effect), in order of value:**
   - CalDAV client mirroring the DAVx⁵ algorithm (PROPFIND caps → `sync-collection` → `calendar-multiget`; `If-Match`/`If-None-Match: *` writes; server wins on conflict).
   - **Inbound iMIP handler inside the mail module we already own**: for each message with a `text/calendar; method=` part (any depth, any transfer encoding): `REQUEST` → PUT VEVENT with our `ATTENDEE;PARTSTAT=NEEDS-ACTION`; `REPLY` → find by `UID`(+`RECURRENCE-ID`), update that attendee's `PARTSTAT`, PUT; `CANCEL` → `STATUS:CANCELLED`. Identify parties from `ORGANIZER`/`ATTENDEE`, never From/Reply-To (RFC 6047 §2.3). Bake in the Outlook quirks Nextcloud hit: tolerate missing `LAST-MODIFIED`/`ORGANIZER`, base64 parts, Windows TZIDs.
   - Accept/decline from our UI = PUT with our `PARTSTAT` → sabre emits the `REPLY` mail for us.
3. **Keep Google out of the write path.** If Google-specific features (Meet links, Google-side sharing) are ever needed, treat Google as an *external attendee* over iMIP, not as a store. Do not use (c) at all.
4. **Free/busy with outsiders: skip.** No option offers it cross-provider; local free/busy comes free with sabre.
5. Deliberate ceilings (`ponytail:`): no `COUNTER`/delegation (out of RFC 6638 scope anyway); no S/MIME verification (nobody signs iMIP in practice — authorize by UID+address match); polling `sync-token` instead of push (single user, LAN/VPS, seconds matter less than a public webhook).

## Open questions

- **sabre re-invite on organizer PUT**: when our code PUTs the organizer's VEVENT with an attendee's updated `PARTSTAT` (applying a mailed REPLY), does sabre's `Schedule\Plugin` treat it as an organizer change and re-`REQUEST` all attendees? iTIP says PARTSTAT-only changes are not significant, but this needs a test against Baikal before relying on it.
- **Baikal `invite_from` + real SMTP**: `IMipPlugin` uses PHP `mail()`; confirm the Pi image routes `sendmail` through the same SMTP identity used by our mail module, or subclass to hand off to our sender so `From` matches `ORGANIZER` (Google/Outlook may drop mismatched senders — unverified).
- **iOS RSVP over CalDAV**: Apple Calendar handles RFC 6638 inboxes, but whether it shows/answers *externally-mailed* invites that our handler PUTs into the calendar (no inbox item) is untested.
- **Google invite-rate caps**: Google's "Avoid Calendar use limits" page (linked from the quota doc) was not fetched; irrelevant if Google is not the store.
- **Build-your-own CalDAV server later?** Not evaluated in depth. If Baikal's PHP dependency becomes the sore point, the DAVx⁵ client algorithm doubles as the server-side spec checklist; scheduling (RFC 6638) is the part to defer, since our iMIP handler already covers the external case.
