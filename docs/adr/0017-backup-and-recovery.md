---
status: accepted
---

# Independent restic backups to Cloudflare R2 with a manual, re-enrolling restore

The owner selected Cy-orchestrated backups using restic as the storage engine, sent to Cloudflare R2 in an account independent of the hosting provider. Sync replicas and revision history are not backups ([ADR-0002](0002-hosting-and-access.md)); this provides the independent copy behind the accepted targets of at most 24 hours of lost changes and restoration within 24 hours. Decided in [Backup & recovery: self-built independent copies and portable restore](https://github.com/chenxin-yan/cyanlabs/issues/21). These are design requirements, not verified guarantees.

## Engine and destination

- Cy owns what is captured and when, as well as verification, restore drills and status reporting. restic owns encryption, deduplication, snapshots, pruning and integrity checks in its open repository format. No custom backup format.
- Back up to Cloudflare R2. Desktop Atlas replicas are an incidental extra copy, not a counted backup.
- Backups run as a scheduled command on the server that runs Cy, next to its database and stored file contents. It is a command of the server release, not of the desktop `cy` CLI, because it must also run while the API is stopped for a migration. Desktops do not pull backups. Scheduling mechanics belong to deployment.

## Protection

- The credential Cy backs up with cannot permanently delete or overwrite existing backup data for a 30-day protection window. Use R2 bucket lock rules on the repository's data. restic's lock files stay outside the protected prefix because restic must delete them. Pruning uses a separate owner-held credential. The exact rule layout belongs to implementation and must be tested.
- Repository passwords and a restore-only R2 key live in 1Password plus one offline copy, together with a written list of every secret a restore must re-issue.

## What is included

- **Included:** all Postgres data (every Module's authoritative data, plus Sync history, tombstones, receipts and conflicts); Sync's stored file contents (current, retained history and conflict candidates); declarative settings.
- **Excluded:**
  - The hub's materialized file tree: Sync regenerates it from Postgres and stored contents.
  - The Notes index: rebuildable.
  - The Calendar cache: Google is the authority.
  - The Mail mirror: Mail reconnects and re-downloads from Gmail after a restore. A restore therefore cannot resurrect a removed account or permanently deleted mail as current state ([ADR-0010](0010-google-mail-client.md)). Mail re-download time is outside the 24-hour restore target, because Gmail stays usable meanwhile.
  - Live credentials: Google tokens, Tailscale keys and database passwords are re-issued on restore rather than backed up.
- **Designated-computer `.git`:** Sync does not carry Git metadata ([ADR-0004](0004-sync-semantics.md)). The computer holding it backs up its whole local Atlas folder, `.git` included, to its own restic repository in the same bucket. It uses its own credential and the same protection, schedule and stale warning, and runs while the computer is on.

## Consistency and schedule

- Each run takes one consistent Postgres snapshot first, then uploads every stored file the snapshot references. A run succeeds only if every referenced file is present in the repository. This needs no write pause, because Sync durably writes and verifies bytes before the commit that references them and never rewrites stored contents.
- Run every 6 hours, so one or two failed runs still stay within the 24-hour loss target.
- Retain every snapshot for 2 days, daily snapshots for 30 days and monthly snapshots for 12 months. Deleted notes and removed data therefore persist in backups for up to a year. This must be disclosed; account or data removal does not promise immediate erasure from backups.

## Monitoring and testing

- Today and Sync status show "last good backup: N hours ago" for the server and the designated computer, and warn after 24 hours. A CLI status command exits non-zero when backups are stale. No external monitoring service: a down server is noticed as an unreachable Cy, and Today covers silent failure.
- Weekly: an automated integrity check reading a sample of backup data. Monthly: an automated restore into a throwaway database that verifies every referenced stored file exists.
- A full manual drill onto a host other than the production host, timed against the 24-hour target, before go-live and then every 6 months.

## Restore

- Restore is a manual, documented runbook: fresh host, restore command, re-issue secrets, reconnect Tailscale, verify. No automatic failover.
- Each backup records its application release and migration version. Restore with that release, then apply the normal forward migrations. Restoring into an older release is refused ([ADR-0015](0015-desktop-distribution-and-sync-lifecycle.md)).
- A restored hub receives a new identity. Replicas that see it treat their previous view as lost and go through the reviewed comparison required for enrollment and reset ([ADR-0004](0004-sync-semantics.md)). Newer local work returns as reviewable candidates rather than silent overwrites or inferred deletions. The new identity also forces a full Notes index rebuild. Pre-restore drafts, operation identities and retries are revalidated against the restored state, never trusted. Desktops therefore recover most rewound Atlas work. Structured data can lose up to the last backup interval.

## Trade-offs

restic adds an external engine to an otherwise self-built system. In return the component that must work after everything else has failed uses a mature, open format instead of new code. R2 costs about twice Backblaze B2 per TB, but stays in its free tier at the current Atlas size. Excluding the Mail mirror keeps backups small and avoids resurrecting removed accounts, at the cost of a slow Mail return after disaster. A new hub identity on restore costs a reviewed reconciliation on each computer but prevents a rewound hub from being mistaken for deletions.

Hosting is being reconsidered after this decision. The backup design is host-independent apart from where the scheduled command runs.
