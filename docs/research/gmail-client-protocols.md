---
ticket: 11
title: "Research: Gmail client protocols (Gmail API vs IMAP vs JMAP)"
date: 2026-09-22
status: done
sources_checked: primary only (Google developer/help docs, IETF RFCs, jmap.io, Fastmail dev docs, library repos); doc "last updated" stamps noted inline
---

# Question

For a self-written, single-user mail client over Gmail (Bun + TS + Effect, on a Pi/VPS), which protocol should the Gmail adapter speak, what constraints does each impose (auth policy, quotas, push, identifiers, labels/threads, send/archive/search/attachments), and how do we keep the mail domain provider-agnostic so Gmail is replaceable (JMAP exit)?

# Summary

- **Gmail API (REST) is the right Gmail adapter.** Google's own verification FAQ says IMAP/SMTP on Gmail requires the full `https://mail.google.com/` restricted scope and tells apps that don't need permanent-delete to "migrate to the Gmail API" and narrower scopes ([FAQ](https://support.google.com/cloud/answer/13463817#IMAP_SMTP)). The API also gives delta sync (`history.list`), native labels/threads, batch, and full Gmail search syntax — IMAP gets these only via non-standard `X-GM-*` extensions.
- **The real constraint is OAuth policy, not quota.** External-user-type project in *Testing* → refresh tokens die after 7 days ([OAuth docs, 2026-05-26](https://developers.google.com/identity/protocols/oauth2#expiration)). Personal/experimental apps are exempt from verification ([Unverified apps](https://support.google.com/cloud/answer/7454865)), so publish to *Production* unverified and accept the unverified-app screen (inference, see F1.3). Quotas are per-minute now (6,000 units/user/min) — irrelevant at single-user scale ([Usage limits, 2026-09-10](https://developers.google.com/workspace/gmail/api/reference/quota)).
- **Password-only IMAP is gone; app passwords still exist** for 2SV accounts but Google labels them "not recommended" ([App passwords](https://support.google.com/accounts/answer/185833)); OAuth XOAUTH2 for IMAP/SMTP needs the restricted full scope ([XOAUTH2](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol#oauth_20_scopes)).
- **Gmail does not offer JMAP** (Google's protocol docs cover only REST/IMAP/POP/SMTP; Google absent from [jmap.io implementations](https://jmap.io/software.html)). JMAP (RFC 8620/8621) is the exit: Fastmail (hosted, API tokens for personal use) or Stalwart (self-host, AGPL, Rust) — both on the same Pi.
- **Link tasks to mail by RFC 5322 `Message-ID`, plus provider-native id + threadId as cache.** Never IMAP UID. Message-ID resolves on every protocol: Gmail `q=rfc822msgid:`, JMAP `Email/query filter.header`, IMAP `SEARCH HEADER`.
- **Boundary:** model the internal `Mail` port on the JMAP data model (immutable Email id, `mailboxIds` set, `keywords`, `threadId`, `messageId[]`, state-token delta sync, `EmailSubmission`). Gmail maps onto it losslessly; the JMAP adapter becomes near-trivial.

# Findings

## F1 — Gmail API

### F1.1 Scopes and restricted-scope policy
- All read/modify scopes (`gmail.readonly`, `gmail.modify`, `gmail.compose`, `gmail.insert`, `gmail.metadata`, `mail.google.com`) are **restricted**; `gmail.send` is sensitive; only `gmail.labels` and add-on scopes are non-sensitive ([Scopes, 2026-09-10](https://developers.google.com/workspace/gmail/api/auth/scopes#restricted-scopes)).
- `gmail.modify` = "read, compose, and send … does not allow immediate, permanent deletion … bypassing the trash." `mail.google.com` should be requested only if you need permanent delete ([Scopes](https://developers.google.com/workspace/gmail/api/auth/scopes#restricted-scopes)). → **Use `gmail.modify` alone.** Archive/trash/label/send all fit.
- Restricted scopes require restricted-scope verification (est. 6 weeks) plus a CASA security assessment "if you store restricted scope data on servers" ([FAQ](https://support.google.com/cloud/answer/13463817#Verification_Process), [Scopes](https://developers.google.com/workspace/gmail/api/auth/scopes#restricted-scopes)) — **only if you launch a user-facing app**; see F1.3.

### F1.2 Refresh-token lifetime (the 7-day trap)
- "A Google Cloud Platform project with an OAuth consent screen configured for an external user type and a publishing status of **Testing** is issued a refresh token expiring in 7 days" ([OAuth 2.0 docs, 2026-05-26](https://developers.google.com/identity/protocols/oauth2#expiration)).
- Other revocation causes that bite a personal server: refresh token unused 6 months; **user changed password and token has Gmail scopes**; >100 live refresh tokens per client ([same](https://developers.google.com/identity/protocols/oauth2#expiration)). → Store refresh token durably; treat `invalid_grant` as "re-run consent", surface it in the OS UI.

### F1.3 Verification for a personal single-user app
- Confirmed: "You need to go through verification before you launch a **user-facing app** … You don't need to go through verification for … **Apps in development**: if your app is experimental or a test build" ([Unverified apps](https://support.google.com/cloud/answer/7454865)).
- Confirmed: unverified apps requesting sensitive/restricted scopes show the "unverified app" screen and are capped at 100 new users lifetime ([Unverified apps](https://support.google.com/cloud/answer/7454865#unverified-app-user-cap), [FAQ](https://support.google.com/cloud/answer/13463817#Danger_UI)).
- Confirmed: *Internal* user type (no verification) is only available if the project belongs to a Google Workspace organisation ([FAQ](https://support.google.com/cloud/answer/13463817#internal-only)).
- **Inference:** for a personal Gmail (`@gmail.com`) account the only user type is External. Set publishing status to **In production** *without* submitting for verification: the 7-day expiry is scoped to "Testing" in Google's text; unverified-production costs you the warning screen ("Advanced → go to app (unsafe)") and a 100-user cap you'll never hit. Google does not publish an explicit sentence saying "production+unverified refresh tokens don't expire"; the claim rests on the 7-day rule being conditioned on Testing. If you have any Workspace account, *Internal* is the clean route.

### F1.4 Quotas & pricing (changed in 2026)
- Per minute per project 1,200,000 units; **per minute per user per project 6,000 units**; daily billing threshold 80,000,000 units/project/day; "Exceeding the quota request limits is planned to incur charges … later in 2026" ([Usage limits, 2026-09-10](https://developers.google.com/workspace/gmail/api/reference/quota)).
- Costs: `messages.get` 20, `messages.list` 5, `history.list` 2, `messages.modify` 5, `messages.batchModify` 50, `messages.send` 100, `messages.attachments.get` 20, `threads.get` 40, `watch` 100 ([per-method table](https://developers.google.com/workspace/gmail/api/reference/quota#per-method-quota)). → 6,000/min/user = 300 `messages.get`/min for one user; initial full sync of a large mailbox needs pacing (~18k messages/hour), steady state is trivial.
- Batch: ≤100 calls per HTTP batch, Google recommends ≤50; each inner call counts individually against quota; execution order not guaranteed ([Batch, 2026-09-10](https://developers.google.com/workspace/gmail/api/guides/batch)).

### F1.5 Sync model (history) and push (Pub/Sub)
- Full sync: `messages.list` → batched `messages.get` (`format=full|raw` first time, `minimal` later); store newest `historyId`. Partial sync: `history.list?startHistoryId=…` returns added/deleted/label-changed message ids ([Sync, 2026-09-15](https://developers.google.com/workspace/gmail/api/guides/sync)).
- "History records are typically available for at least one week and often longer … might be significantly shorter"; out-of-range → HTTP 404 → full sync ([Sync](https://developers.google.com/workspace/gmail/api/guides/sync#limitations)). → Pi offline >~1 week means full resync; design for it.
- Push: `users.watch` publishes `{emailAddress, historyId}` to a Cloud Pub/Sub topic you own; grant publish to `gmail-api-push@system.gserviceaccount.com`; subscription may be **pull** (no public webhook needed — fine behind NAT) or push; must re-`watch` at least every 7 days (Google suggests daily); max 1 notification/sec/user; Pub/Sub can drop/delay so you must still poll `history.list` as fallback ([Push, 2026-09-15](https://developers.google.com/workspace/gmail/api/guides/push)).
- **Ponytail take:** `history.list` costs 2 units; polling every 30 s is 4 units/min against a 6,000/min budget. Skip Pub/Sub entirely at first; add it when 30 s latency actually hurts.

### F1.6 Data model: labels, threads, identifiers
- `Message.id` is "The immutable ID of the message"; `threadId`, `labelIds[]`, `historyId`, `internalDate` (epoch ms, the value Gmail orders by), `payload` (parsed MIME tree with headers) or `raw` (base64url RFC 5322) ([users.messages, 2026-05-06](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages)).
- Gmail has no folders: a message carries a set of label ids; system labels include `INBOX`, `SENT`, `DRAFT`, `TRASH`, `SPAM`, `STARRED`, `UNREAD`, `IMPORTANT`. **Archive = `messages.modify { removeLabelIds: ["INBOX"] }`** (5 units); trash = `messages.trash` (20). Same Gmail id is the decimal `X-GM-MSGID` over IMAP ([IMAP extensions, 2026-09-15](https://developers.google.com/workspace/gmail/imap/imap-extensions#access_to_the_unique_message_id_x-gm-msgid)).
- Threads: replying requires `threadId` + RFC-compliant `References`/`In-Reply-To` + matching `Subject` ([users.messages](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages)). `threads.get` = 40 units returns all messages in one call.
- Message-ID lookup: `messages.list?q=rfc822msgid:<value>` — `rfc822msgid` is a documented Gmail search operator ([Search operators](https://support.google.com/mail/answer/7190)); `q` accepts the full web search syntax (`label:`, `has:attachment`, `newer_than:`, `in:archive`, `header:` …).

### F1.7 Send, attachments
- Send: `messages.send` with a base64url RFC 5322 message (build it yourself or with a MIME builder); 100 units; 500 recipients/message cap ([Usage limits](https://developers.google.com/workspace/gmail/api/reference/quota)). `drafts.create` (10) + `drafts.send` (100) if you want server-side drafts visible in the Gmail web UI.
- Attachments: parts in `payload.parts[]` with `filename` and `body.attachmentId`; fetch via `messages.attachments.get` (20 units) ([users.messages](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages)). Or `format=raw` and parse MIME locally (one call, 20 units, whole message).

### F1.8 TS library options
- `googleapis` (official, generated, very large) vs hand-rolled `fetch`. The surface used here is ~10 endpoints + one token-refresh POST. **Ponytail: hand-roll** — a `fetch` wrapper with `Authorization: Bearer`, exponential backoff on 403/429 per Google's algorithm ([Usage limits → Resolve time-based quota errors](https://developers.google.com/workspace/gmail/api/reference/quota#exponential)), and a refresh call to Google's token endpoint. No dependency; Bun-native; Effect-friendly. Add `googleapis` only if you need many more Google services.

## F2 — IMAP + SMTP against Gmail

### F2.1 Authentication status (checked 2026-09)
- Workspace: "The less secure apps enforcement setting is no longer available in the Google Admin console … Google is limiting password-based programmatic sign-ins" ([Workspace admin help, 2026-09-18](https://knowledge.workspace.google.com/admin/apps/control-access-to-less-secure-apps)).
- Personal Gmail: "Gmail no longer supports third-party apps or devices which require you to share your Google username and password"; since January 2025 IMAP is always on; ≤15 simultaneous IMAP clients ([Add Gmail to another client](https://support.google.com/mail/answer/77657)).
- **App passwords still exist** (16-digit, require 2-Step Verification, revoked on password change, unavailable with security-key-only 2SV or Advanced Protection) but "aren't recommended and are unnecessary in most cases" ([App passwords](https://support.google.com/accounts/answer/185833)). They work for IMAP/SMTP today; Google's own admin table still lists "create an app password" for office devices ([Workspace admin help](https://knowledge.workspace.google.com/admin/apps/control-access-to-less-secure-apps)). Treat as legacy that Google can remove without notice.
- OAuth for IMAP/POP/SMTP: SASL `XOAUTH2` (`base64("user=…^Aauth=Bearer …^A^A")`), scope **`https://mail.google.com/` only** (or `gmail.imap_admin` via Workspace domain-wide delegation) ([XOAUTH2, 2026-09-15](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol)). Verification FAQ: IMAP/SMTP apps "will need to submit … for the restricted scope verification"; SMTP-only with the full scope "violates the minimum scope policy" → migrate to `gmail.send` via API ([FAQ](https://support.google.com/cloud/answer/13463817#IMAP_SMTP)). Same 7-day Testing expiry applies since it's the same OAuth token.

### F2.2 Gmail IMAP extensions (`X-GM-EXT-1`)
- Advertised in `CAPABILITY`; `IDLE` supported; `X-GM-RAW "<gmail search>"` in `SEARCH`; `X-GM-MSGID` (u64, == API id in decimal) and `X-GM-THRID` fetchable and searchable; `X-GM-LABELS` fetch/`STORE +X-GM-LABELS`/search; RFC 6154 special-use `\All`, `\Important`, etc.; `XLIST` deprecated since 2013 ([IMAP extensions, 2026-09-15](https://developers.google.com/workspace/gmail/imap/imap-extensions)).
- Quirks (Google-documented): labels are exposed as folders, so one message appears in several folders with different UIDs; "You can find messages you delete from an IMAP folder in your 'All Mail' label" — i.e. expunge-from-INBOX == archive, unless the account setting routes deletes to Trash (then permanent deletion after 30 days); SMTP-sent mail is auto-copied to Sent, so clients must not append their own copy ([IMAP client settings](https://support.google.com/mail/answer/78892)). "Folder size limits" can hide messages from IMAP entirely ([XOAUTH2 → imap_admin note](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol#oauth_20_scopes), [Add Gmail to another client](https://support.google.com/mail/answer/77657)).
- No documented Gmail equivalent of `history.list` over IMAP; delta sync would rely on CONDSTORE/QRESYNC if advertised (not listed in Google's sample `CAPABILITY`) or per-folder UID scans. Gap noted below.

### F2.3 TS libraries
- **imapflow 2.0.5** (2026-09-15): written in TypeScript, ESM+CJS, Node ≥20, "runs on Bun (tested against the latest release)", auto-handles CONDSTORE/QRESYNC/IDLE/COMPRESS, "Gmail support — labels, raw search via X-GM-EXT-1", MIT ([repo](https://github.com/postalsys/imapflow)).
- **nodemailer** SMTP with `auth.type: "OAuth2"` (accessToken, or clientId/secret/refreshToken auto-refresh, or `oauth2_provision_cb`); Gmail token "must include the `https://mail.google.com/` scope" ([nodemailer OAuth2](https://nodemailer.com/smtp/oauth2)).

## F3 — JMAP (RFC 8620 core, RFC 8621 mail)

### F3.1 Data model and why it's the right shape for the port
- Email `id` is "immutable; server-set … NOT the Message-ID header"; `blobId` (raw RFC 5322 bytes), `threadId` (immutable), `mailboxIds: Id[Boolean]` (must be in ≥1 mailbox; id does not change on move; multiple mailboxes = labels), `keywords` (`$seen`, `$flagged`, `$draft`, `$answered`, arbitrary), `receivedAt`, convenience `messageId: String[]`, `inReplyTo`, `references`, `from/to/cc/bcc/subject/sentAt`, flattened `textBody/htmlBody/attachments` + `bodyValues` ([RFC 8621 §4.1](https://www.rfc-editor.org/rfc/rfc8621.html#section-4.1)).
- Mailbox has `role` from the IANA IMAP mailbox-name-attributes registry (`inbox`, `archive`, `sent`, `trash`, `junk`, `drafts`…), one role per mailbox ([RFC 8621 §2](https://www.rfc-editor.org/rfc/rfc8621.html#section-2)).
- Delta sync: every type has `/changes` (`sinceState` → created/updated/destroyed) and `/queryChanges`; push via `PushSubscription` or `EventSource` (SSE) with an `EmailDelivery` pseudo-type for new-mail-only wakeups ([RFC 8621 §1.5, §4.3](https://www.rfc-editor.org/rfc/rfc8621.html#section-1.5); RFC 8620 §7).
- Search: `Email/query` filter with `text`, `from`, `to`, `subject`, `body`, `inMailbox`, `inMailboxOtherThan`, `hasKeyword`, `hasAttachment`, `before/after`, and **`header: [name, value]`** (→ Message-ID lookup), plus `SearchSnippet/get` for highlighted previews ([RFC 8621 §4.4.1](https://www.rfc-editor.org/rfc/rfc8621.html#section-4.4.1), [§5](https://www.rfc-editor.org/rfc/rfc8621.html#section-5)).
- Send: `Email/set` create (draft with `$draft`) then `EmailSubmission/set` referencing `emailId` + `identityId`; server derives the SMTP envelope; `onSuccessUpdateEmail` moves it to Sent; optional `undoStatus`/FUTURERELEASE ([RFC 8621 §7](https://www.rfc-editor.org/rfc/rfc8621.html#section-7)). Archive = update `mailboxIds` (drop inbox, add `role: archive` mailbox). Attachments = `blobId` via the session's download URL; uploads via upload URL (RFC 8620 §6).
- Multiple method calls per HTTP request with result references (`#ids`) — batching is native and ordered, unlike Gmail batch ([RFC 8620 §3.7](https://www.rfc-editor.org/rfc/rfc8620.html#section-3.7)).

### F3.2 Providers (Gmail not among them)
- Google's Gmail developer docs describe REST, IMAP, POP and SMTP only ([XOAUTH2 page](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol)); Google appears nowhere on the JMAP implementations list ([jmap.io/software](https://jmap.io/software.html)). **Inference: Gmail has no JMAP endpoint** (no primary source states the negative).
- **Fastmail** (hosted): JMAP mail + submission + contacts (RFC 9610), IMAP/SMTP/CalDAV/WebDAV too; session at `https://api.fastmail.com/jmap/session`; "building an app for just yourself" → generate an **API token** (Bearer) — no OAuth registration needed; OAuth clients are registered manually by contacting Fastmail ([Fastmail dev docs](https://www.fastmail.com/for-developers/integrating-with-fastmail/)).
- **Stalwart** (self-host, Rust, AGPLv3): "complete support for JMAP Mail, Calendars, Contacts, File Storage, Sharing"; ships an IMAP-to-JMAP proxy and **Vandelay**, a migration tool importing from "JMAP, IMAP, CalDAV, CardDAV, WebDAV, ManageSieve, Maildir, **Google Takeout** and MS Exchange" into a JMAP server ([jmap.io/software](https://jmap.io/software.html)). Fits "own the server on the Pi/VPS".
- Also: Cyrus IMAP 3.x (BSD, JMAP maintained by Fastmail engineers), Apache James / tmail-backend (Java), atmail (proprietary) ([jmap.io/software](https://jmap.io/software.html); [Apache James JMAP](https://james.apache.org/server/config-jmap.html)).

### F3.3 TS libraries
- **jmap-jam**: "tiny (~2kb gzipped), strongly-typed JMAP client with zero runtime dependencies", Web Fetch + ESM (Node ≥18 / browser / Bun), typed `Email/Mailbox/Thread/SearchSnippet/Identity/EmailSubmission/VacationResponse`, `requestMany` with `$ref` result references, `uploadBlob/downloadBlob`, `connectEventSource` (SSE push); last commit 2026-09-22 ([repo](https://github.com/htunnicliff/jmap-jam)). Also `jmap-client-ts`, `jmap-yacl`, `jmap-kit`, `@upyo/jmap` (send-only) ([jmap.io/software](https://jmap.io/software.html)).
- Ponytail: JMAP is JSON over `fetch`; jmap-jam is small enough to adopt, or hand-roll `request(methodCalls)` in ~50 lines. Either is fine.

## F4 — Stable identifiers for linking a task to a message

| Identifier | Stable? | Portable across providers? | Resolve on Gmail API | Resolve on IMAP | Resolve on JMAP |
|---|---|---|---|---|---|
| RFC 5322 `Message-ID` | Yes (set by sender; not guaranteed unique/present for spam/drafts) | **Yes** | `q=rfc822msgid:<id>` ([operators](https://support.google.com/mail/answer/7190)) | `UID SEARCH HEADER Message-ID "<id>"` (RFC 3501) | `Email/query filter.header ["Message-ID","<id>"]` ([RFC 8621 §4.4.1](https://www.rfc-editor.org/rfc/rfc8621.html#section-4.4.1)) |
| Gmail `Message.id` (hex) == `X-GM-MSGID` (decimal) | Yes, immutable, across labels ([users.messages](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages), [IMAP ext](https://developers.google.com/workspace/gmail/imap/imap-extensions#access_to_the_unique_message_id_x-gm-msgid)) | No | direct | `UID SEARCH X-GM-MSGID n` | n/a |
| Gmail `threadId` == `X-GM-THRID` | Yes | No | direct | `UID SEARCH X-GM-THRID n` | n/a |
| JMAP Email `id` / `threadId` | Yes, immutable, survives moves ([RFC 8621 §4.1.1](https://www.rfc-editor.org/rfc/rfc8621.html#section-4.1.1)) | No (server-specific; equal to IMAP RFC 8474 OBJECTID if server supports it, §1.6) | n/a | n/a | direct |
| IMAP UID | **No** — per-mailbox, reset by `UIDVALIDITY`; on Gmail every label is a folder so one message has N UIDs | No | n/a | direct | n/a |

**Rule:** the task links store `{ messageId: string | null, provider: "gmail" | "jmap" | "imap", providerId: string, threadId: string }`. `messageId` is the canonical, migration-surviving key; `providerId` is the fast path. On provider switch, re-resolve by `messageId` and rewrite `providerId`.

# Comparison table

| Concern | Gmail API | IMAP + SMTP (Gmail) | JMAP (Fastmail / Stalwart) |
|---|---|---|---|
| Auth for personal single-user | OAuth `gmail.modify` (restricted); External+Testing = 7-day tokens → publish unverified ([F1.2–F1.3](#f12-refresh-token-lifetime-the-7-day-trap)) | OAuth `mail.google.com` (restricted, policy pushes you to API) or app password (2SV, "not recommended") ([F2.1](#f21-authentication-status-checked-2026-09)) | Fastmail API token / Stalwart local credentials; no third-party consent ([F3.2](#f32-providers-gmail-not-among-them)) |
| Delta sync | `history.list` (2 units; ~1 week window) | none native; CONDSTORE/QRESYNC not advertised by Gmail | `*/changes` state tokens, standard |
| Push | Pub/Sub `watch` (renew ≤7 d, pull sub OK) or poll | `IDLE` per folder | EventSource/PushSubscription (`EmailDelivery`) |
| Labels vs folders | native `labelIds` set | labels as folders; `X-GM-LABELS` to see set | `mailboxIds` set (labels-capable) |
| Threads | `threadId`, `threads.get` | `X-GM-THRID` | `threadId`, `Thread/get` |
| Archive | remove `INBOX` label | expunge from INBOX (→ All Mail) | remove inbox, add `archive` mailbox |
| Search | full Gmail syntax via `q` | `X-GM-RAW` (same syntax) | `Email/query` filters + snippets |
| Attachments | `attachments.get` or `format=raw` | `BODY[part]` | `blobId` download |
| Send | `messages.send` raw MIME (100 units) | SMTP XOAUTH2 (needs full scope) | `EmailSubmission/set` |
| Batch | ≤100 (rec. ≤50), unordered | pipelining | native, ordered, result refs |
| Quota (single user) | 6,000 units/min/user, paid overage planned later 2026 — non-issue | 15 concurrent connections | Fastmail rate-limits per `rateLimit` SetError; Stalwart self-set |
| TS lib | hand-rolled `fetch` (or `googleapis`) | imapflow 2.x (Bun-tested) + nodemailer | jmap-jam (zero-dep) or hand-rolled |
| Lock-in | high (ids, labels, history) — contained by port | medium (standard, but Gmail semantics leak) | low (open standard, self-hostable) |

# Recommendation (autonomy rule: provider-agnostic boundary)

1. **Define the `Mail` port in JMAP's shape**, not Gmail's: `Email { id, threadId, blobId, mailboxIds: Set<MailboxId>, keywords: Set<string>, messageId: string[], receivedAt, from/to/subject, bodyRefs, attachments[] }`, `Mailbox { id, role, name }`, `changes(sinceState) → {created, updated, destroyed, newState}`, `query(filter)`, `set(update)`, `submit(emailId)`, `blob(id)`. JMAP is an IETF standard designed to round-trip IMAP/Gmail-style labels ([RFC 8621 §1](https://www.rfc-editor.org/rfc/rfc8621.html#section-1)), so Gmail maps onto it 1:1 (`labelIds`→`mailboxIds`, `UNREAD` label→`!$seen`, `historyId`→state, `messages.modify`→`Email/set`). The exit adapter is then the thin one.
2. **Gmail adapter = Gmail REST API, scope `gmail.modify` only.** Skip IMAP for Gmail: same restricted OAuth burden (worse — full scope), no delta sync, label/folder impedance, and Google's policy text steers IMAP apps to the API ([FAQ](https://support.google.com/cloud/answer/13463817#IMAP_SMTP)).
3. **Auth setup:** own GCP project; consent screen External; add only `gmail.modify`; set status **In production**, do not submit for verification; run the desktop/loopback code flow once; persist the refresh token; handle `invalid_grant` by prompting re-consent (password change revokes Gmail-scoped tokens). If a Workspace account exists, use Internal instead. Re-check the [OAuth docs](https://developers.google.com/identity/protocols/oauth2#expiration) if tokens ever die at 7 days in production — that would falsify F1.3's inference.
4. **Sync:** `history.list` polling (30–60 s) with 404→full-sync fallback. Store `historyId`. Skip Pub/Sub; add later if latency matters (pull subscription, daily `watch` renewal, still keep the poll).
5. **Identifiers:** store Message-ID + providerId + threadId per F4. Never IMAP UID.
6. **Libraries:** hand-rolled `fetch` client for Gmail (≈150 lines incl. backoff + token refresh); `jmap-jam` or hand-rolled for the JMAP adapter; `imapflow` + `nodemailer` only if a generic-IMAP adapter is ever needed (it isn't, for Gmail or JMAP providers).
7. **Exit path, in order of autonomy:** (a) Stalwart on the same Pi/VPS, migrate with Vandelay from Google Takeout or IMAP, keep Gmail address forwarding if needed; (b) Fastmail with an API token. Either way the `Mail` port is untouched and task links re-resolve via Message-ID.

`→ skipped: Pub/Sub push, IMAP adapter, googleapis dependency; add when poll latency hurts / a non-JMAP non-Gmail account appears / >1 Google API is needed.`

# Open questions

1. **Production-unverified refresh-token longevity** is inferred from the 7-day rule being conditioned on "Testing" ([OAuth docs](https://developers.google.com/identity/protocols/oauth2#expiration)); Google publishes no affirmative statement. Verify empirically after 8 days; fallback is a Workspace account (Internal) or a re-consent job.
2. **Does the Cloud project need billing enabled** for Gmail API or Pub/Sub at zero cost? Not checked against primary sources (Pub/Sub pricing/quotas page not fetched). Gmail API itself says standard use "is available at no additional cost" ([Usage limits](https://developers.google.com/workspace/gmail/api/reference/quota#pricing)).
3. **Gmail IMAP CONDSTORE/QRESYNC support** — Google's docs don't list them; unverified. Irrelevant if IMAP adapter is skipped.
4. **Fastmail JMAP calendar** — "will be opening up JMAP access as well, as soon as the specification is finalized" ([Fastmail dev docs](https://www.fastmail.com/for-developers/integrating-with-fastmail/)); matters for the calendar ticket, not this one. Stalwart already claims JMAP calendars/contacts ([jmap.io/software](https://jmap.io/software.html)).
5. **Gmail "paid overage later in 2026"** ([Usage limits](https://developers.google.com/workspace/gmail/api/reference/quota#billing-threshold)) — terms not yet published; single-user usage is orders of magnitude under 80M units/day, but re-check when Google announces.
6. **Effect.ts integration detail** (Layer per adapter, `Schedule` for backoff/poll) is out of scope here; no external source needed.
