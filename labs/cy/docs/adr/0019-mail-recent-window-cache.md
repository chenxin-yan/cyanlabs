---
status: accepted
---

# Mail caches the last 30 days and fetches older mail on demand

Replace the full ordinary-mail mirror from [ADR-0010](0010-google-mail-client.md) with a bounded cache. Keep whole messages for recent and recently opened mail, and fetch older mail from Gmail when needed. Everything else in ADR-0010 stands: Gmail's authority, history polling, deletion following, account removal, Gmail-backed search, explicit drafts and the untrusted-content boundary. Decided while settling [Deployment contract: NixOS server ingress, capacity and portable exit](https://github.com/chenxin-yan/cyanlabs/issues/22).

The owner preferred not to download whole mailboxes. ADR-0010 already sends search to Gmail, so mail outside a recent window rarely needs to be local.

## Cache rules

- **First connection:** download whole raw messages (attachments included) for the last 30 days of ordinary mail, newest first, so the inbox fills from the top. There is no separate headers pass: each message is either fully cached or absent, and ADR-0010's single raw representation stays.
- **Ongoing:** history polling downloads new ordinary mail as it arrives. It applies label changes and provider-confirmed deletions to cached messages, and ignores changes to messages that aren't cached.
- **Older list pages:** scrolling an inbox or label past the window fetches pages from Gmail, the same way search does. These are disposable query results ([ADR-0014](0014-surface-runtime.md)), not cached mail.
- **Opening an older message:** downloads its raw message into the cache.
- **Cleanup:** a daily sweep removes cached messages that are both older than 30 days and not opened in the last 30 days. Gmail still holds them.
- **Coverage:** status reports whether the last 30 days are complete, never "whole mailbox complete". Spam and Trash stay on demand, as in ADR-0010.
- **Disk:** above the server's storage threshold, Mail pauses downloads and reports incomplete coverage. It never drops cached mail to make room beyond the normal sweep. The threshold is set by the deployment contract.

## Trade-offs

Older mail, and list pages past the window, need Gmail to be reachable. During a Gmail outage only cached mail opens; anything else shows that it needs Gmail. In return, storage stays roughly flat, connecting an account takes minutes rather than hours, and the 80 GB server disk is no longer a budget risk.

Fetching headers first was rejected:

- Gmail charges 20 quota units for headers and 60 for a whole message, so a headers pass followed by whole messages costs more ([usage limits](https://developers.google.com/workspace/gmail/api/reference/quota)).
- It adds a third "headers only" state with its own sync and cleanup.
- Its usual benefits (slow links, whole-mailbox scope, tight storage) don't apply to a server caching a 30-day window.
- Google's [sync guide](https://developers.google.com/workspace/gmail/api/guides/sync) likewise fetches whole messages the first time and caches them.

At the per-user limit of 6,000 units per minute, a 30-day backfill runs at about 100 messages a minute. One-minute history polling costs about 2,900 units per account per day.
