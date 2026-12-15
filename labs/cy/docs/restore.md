# Recover the Foundation database

Use this with the owner present. [Foundation #50](https://github.com/chenxin-yan/cyanlabs/issues/50) needs a **timed restore from R2 on a different machine**. A passing local test or monthly check does not count. This procedure covers Postgres only, not future Sync files or Google accounts.

## Record the recovery point during deployment

For a migration on an existing database, the owner records the automatic pre-migration backup on a separate trusted computer. Pause scheduled backups, other writers and pruning for the switch; wait for in-flight jobs to finish. Use the restore-only credential on that computer to save `restic --no-cache --no-lock snapshots --host cy --path /cy.dump --json` privately immediately **before** the switch and again when the migration step finishes, even if activation fails. First initialization has no prior database to back up.

Require exactly one new snapshot ID, a successful `backup` entry for the switch in `backup_runs` and tags matching the outgoing release and schema. Save that snapshot’s **full 64-character `id`**, timestamp, tags, target release and deployment outcome in the private off-host deployment record before resuming jobs. Do not use the displayed short ID or infer the recovery point from tags alone. A missing, ambiguous or interrupted record requires owner review. The record does not prevent pruning.

## Rehearse before going live

1. Start the clock **before** preparing a disposable Linux VM. Allow space for the dump and a second database. Do not mount production disks, forward agents, join the tailnet, run backup timers or expose a listener. Permit outbound access to R2. Use a non-root shell as the VM’s local `cy` user.
2. Choose a quiet window without backup or pruning jobs. Privately note a `backup_runs` row known to predate the latest snapshot. The first snapshot may have no history: take a second successful backup on the server before the drill. A snapshot cannot contain the result of its own upload.
3. Bring only the repository location, the original restic password and the **read-only** R2 credential into the VM. Use owner-readable files on temporary storage, not shell history, flake inputs or command arguments. Set `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE` and `AWS_SHARED_CREDENTIALS_FILE` as in [Postgres backups](../README.md#postgres-backups). No writer, prune or provisioning credentials.

Inspect the snapshot privately. No repository lock is taken with read-only access:

```sh
restic --no-cache --no-lock snapshots --host cy --path /cy.dump --latest 1
```

Expect one snapshot with `release:` and `schema:` tags. Verify the release against the deployment record, not just the tag. Stop on missing or unexpected tags, an untrusted archive, or a changing latest snapshot. The command below selects the latest snapshot at restore time; it does not accept a snapshot ID. Keep the repository quiet through verification.

Use the **matching server artifact**, not today's build or a source run defaulting to `dev`. Set `CY_SERVER_DIR` to the directory containing its `dist/` and production dependencies. Use that release's Node, PostgreSQL 18 tools and restic on `PATH`.

In the disposable VM only, start a fresh private cluster. Run the following blocks in the same Bash shell. On failure, stop and preserve the diagnostic privately; do not retry into a partially populated database.

```sh
set -eu
umask 077
CY_POSTGRES_SOCKET=$(mktemp -d /tmp/cy-drill.XXXXXXXX)
export CY_POSTGRES_SOCKET
export PGDATA="$CY_POSTGRES_SOCKET/data"
test "$(id -un)" = cy
initdb -D "$PGDATA" -U drill_admin --auth-local=peer --auth-host=reject --no-locale -E UTF8
# Allow the VM user to bootstrap only this private cluster, then remove the mapping.
printf 'bootstrap cy drill_admin\n' > "$PGDATA/pg_ident.conf"
printf 'local all drill_admin peer map=bootstrap\nlocal all cy peer\n' > "$PGDATA/pg_hba.conf"
pg_ctl -D "$PGDATA" -l "$CY_POSTGRES_SOCKET/postgres.log" -o "-h '' -k $CY_POSTGRES_SOCKET" -w start
createuser -h "$CY_POSTGRES_SOCKET" -U drill_admin -w --no-superuser --no-createrole --createdb cy
createdb -h "$CY_POSTGRES_SOCKET" -U drill_admin -w -T template0 -O cy cy
printf 'local all cy peer\n' > "$PGDATA/pg_hba.conf"
pg_ctl -D "$PGDATA" -l "$CY_POSTGRES_SOCKET/postgres.log" -w restart
test "$(psql -XwAt -h "$CY_POSTGRES_SOCKET" -d cy -c 'SHOW is_superuser')" = off
```

Restore as the database owner. Do **not** run migrations first; the restore command rejects a nonempty target and checks migration history after loading.

```sh
node "${CY_SERVER_DIR:?}/dist/backup.mjs" restore
psql -X -w -v ON_ERROR_STOP=1 -h "$CY_POSTGRES_SOCKET" -d cy <<'SQL'
SELECT id, kind, finished_at, succeeded, release, schema_version
FROM backup_runs ORDER BY id DESC LIMIT 5;
BEGIN;
CREATE TABLE cy_restore_write_probe (value integer);
INSERT INTO cy_restore_write_probe VALUES (1);
SELECT value FROM cy_restore_write_probe;
ROLLBACK;
SQL
```

Compare the recovered row to the pre-snapshot record and confirm the write returned `1`. Recheck that the latest snapshot ID did not change. An empty history or an unexpected row is not proof of recovery. Stop the cluster and destroy the VM, its disks, temporary credentials and any snapshots of it, including after a failed trial.

```sh
pg_ctl -D "$PGDATA" -m fast -w stop
```

Record UTC start/end, elapsed time, release, schema, age of the recovered snapshot at the start, verification outcomes and VM cleanup on #50. Do not publish raw output, endpoints, account identifiers or credentials. Compare both elapsed time and potential data loss with the [24-hour targets](adr/0017-backup-and-recovery.md). Repeat with representative real data after Tasks, then every six months.

## If the server is actually lost

Fence the old server first. Keep API, migrations, timers and all other writers stopped on the replacement. Rebuild from the owner's trusted dotfiles and pinned inputs. Provision an empty `cy` database owned by the service role on durable storage. **Skip the disposable cluster commands.** Set `CY_POSTGRES_SOCKET` to the replacement's private socket directory, confirm the host, role and target, then follow the snapshot, release and restore checks above. For a real loss, replace the drill’s exact-row comparison with these checks: confirm the recovered database matches the trusted release’s migration history, inspect the recovered history against any surviving off-host records, and require the rolled-back write to succeed. Empty history can be legitimate for the first snapshot. If there is no independent record, note that historical completeness is unverified; investigate unexpected gaps before resuming writes. If a newer release is required, upgrade separately using the [migration procedure](../README.md#hosted-deployment). Never downgrade a migrated database.

### Recover a pre-migration snapshot that is no longer latest

If a later backup superseded the recovery point, do **not** delete or retag anything on R2. Set `snapshot_id` from the private off-host deployment record. With the repository quiet, require that exact ID, timestamp and tags in `restic --no-cache --no-lock snapshots --host cy --path /cy.dump --json`. If the record or snapshot is missing or inconsistent, stop. The owner must explicitly approve a different recovery point and the potential lost changes before proceeding. In a private, isolated recovery shell, copy just that snapshot into a fresh encrypted repository on a volume with space for the extra copy:

```sh
set -eu
umask 077
[[ ${snapshot_id:?} =~ ^[0-9a-f]{64}$ ]]
source_repo=${RESTIC_REPOSITORY:?}
staging=$(mktemp -d "${TMPDIR:-/tmp}/cy-snapshot.XXXXXXXX")
export RESTIC_REPOSITORY="$staging/repo"
restic --no-cache init
restic --no-cache --no-lock copy --from-repo "$source_repo" --from-password-file "${RESTIC_PASSWORD_FILE:?}" "$snapshot_id"
restic --no-cache snapshots --host cy --path /cy.dump
```

Require one snapshot with the expected tags and time. The copy gets a new ID. Run the normal restore using this local repository and the release recorded on the selected snapshot. Verify before retiring the temporary copy. Exit the recovery shell and confirm the production writer points to R2, not staging, before taking another backup.

### Recovery material

- Recover the **existing** restic password and a restore-only R2 key from 1Password or the offline copy. A new password cannot decrypt the old repository. Remove the restore key from the replacement after use. The prune key stays with the owner.
- Revoke the lost host's access. Replace its SSH and sops decryption identities, re-encrypt the host secrets to the new recipient, and enroll a fresh Tailscale device. Reissue the bucket-scoped backup credential and the zone-scoped ACME DNS token. Renew TLS and check the DNS record points at the new private address. Rotate any exposed credentials; a compromised repository password requires a separate incident response.
- Postgres uses peer authentication, not a stored password. There are no Google tokens or Sync identities in Foundation. Extend this checklist before those Modules go live.

Only after the data and private ingress checks pass, start the matching application and resume timers. Verify a new off-site backup and `cy status` from both desktops before resuming use. Keep the old host fenced. A successful drill never authorizes switching a live host.
