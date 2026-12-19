# Pi drive drill ([#49](https://github.com/chenxin-yan/cyanlabs/issues/49))

**Manual only, before storing real Cy data.** The owner must be present, authorize every real check and personally cut power. This interrupts the whole Pi, including Hermes and Atlas sync. Agree on downtime, verify independent backups and local recovery access, and let sync finish first. No sudo, service changes, credentials, unattended runs or automated power control.

**Stop on any failure or uncertainty.** Save evidence off the Pi and return to the owner. No further cuts, deployment, repair, reinitialization or deletion of evidence. A disconnect alone proves nothing. See [ADR-0023](../../docs/adr/0023-raspberry-pi-server-and-alchemy.md); repeat with the Sync hub when it exists.

## Before each of at least three trials

- Use Bash and GNU coreutils on both machines. Run `drill.sh` as a regular user with PostgreSQL 18 tools on `PATH`. Use `witness.sh` on a separately powered Linux machine in a private, persistent directory outside the repository. Keep command output, exit statuses and UTC times there.
- `on_pi` below stands for the owner's approved non-interactive transport to run the indicated command on the Pi, **not** a bundled command. Use bidirectional standard input/output without a PTY or line buffering; keep stderr and exit status separate. Use the same user and tools after reboot. Never forward a database port.
- Record the boot ID, existing service health (including Hermes and Atlas sync) and failed units for comparison. Confirm with `findmnt -T "$parent"`, `lsblk` and `df -h "$parent"` that the chosen short, canonical, user-writable parent is on the Corsair MP600 MINI, has ample space and survives reboot. Do not use tmpfs, an automatically cleaned directory or a live service's state directory.

```bash
# On the Pi, with parent set as above
./drill.sh init "$parent"
# Set dir to the exact printed Trial directory; save it off-machine too.
./drill.sh start "$dir"
```

Review the full `pg_test_fsync` output **before proceeding**. Compare the active WAL sync method, `fsync` and `fdatasync` latency with unsynced writes. Expect a credible flush cost; errors, implausibly fast flushes or ambiguous results need owner review. There is no universal cutoff and timing alone cannot prove durability. `start` must report `on` three times (fsync, synchronous commit, full-page writes), the WAL sync method and `f` (not in recovery).

## Write and recover

On the witness, set `dir` to the saved absolute Pi path. Use Bash without `errexit` so you can capture both statuses. The recorder’s stdout must go back to the writer, not the terminal:

```bash
trial=${dir##*/}
coproc WRITER { on_pi ./drill.sh load "$dir"; }
writer=$WRITER_PID
send=${WRITER[1]}
./witness.sh record "$trial" <&"${WRITER[0]}" >&"$send"
recorder=$?
exec {send}>&-
wait "$writer"
echo "writer and recorder: $? $recorder"
```

One writer inserts consecutive IDs into a logged table. It emits a trial-tagged line only after `psql` returns successfully. The witness syncs each complete line to a new `$trial.acks` before echoing it back. The writer waits for that exact receipt before starting another transaction. Only while `Durable:` is advancing, with no errors, may the owner physically disconnect power. Restore power and let the Pi boot. Expect a transport failure at the cut and recorder status **0**. Record the final count. A stalled stream, early exit, cap of one million writes or failed recorder invalidates the trial.

1. Confirm a new boot ID, the same mount and normal operation of **all** previously healthy services. Check failed units, Hermes responsiveness, Atlas sync status and boot logs for storage or filesystem errors. Do not mask failures with restarts.
2. On the Pi run `./drill.sh start "$dir"` on the **same** directory. This is not a system service. Require automatic WAL recovery without intervention, the same settings as before, and `server.log` showing interrupted shutdown, recovery and readiness without corruption or I/O errors. Never remove a PID file or reset WAL.
3. On the witness run:

```bash
on_pi ./drill.sh rows "$dir" | ./witness.sh verify "$trial"
echo "reader and verifier: ${PIPESTATUS[*]}"
```

Require **0 0** and the same nonzero acknowledgement count as recorded. Every witnessed ID must match in order. At most one extra recovered ID is allowed, and it must be the next consecutive ID: the cut may have interrupted delivery after commit. Do not count an incomplete final line as an acknowledgement.

4. After saving evidence, on the Pi run `./drill.sh stop "$dir"` then `./drill.sh clean "$dir"`. Confirm the directory is gone. Remove any staged kit files belonging to this drill only. Never glob or remove the parent. After failure, defer cleanup to the owner after evidence review.
5. Start fresh for the next trial only after a full pass and renewed approval. Record pass **or fail** on #49: hardware/filesystem and PG version, timings, trial IDs, cut/boot times, recovery evidence, witnessed/matched/extra counts, service checks, cleanup and any gaps. Keep raw logs private; publish no secrets or personal data.

## Offline witness self-check

From this directory, without a Pi or database, expect two matches plus one extra, then a missing-commit error for ID 2 (even though the row count equals the acknowledgement count):

```bash
(
  set -eu
  witness=$PWD/witness.sh
  tmp=$(mktemp -d)
  cd "$tmp"
  trial=cy-durability.test0001
  receipts=$(printf '%s\n' "$trial:1" "$trial:2" | "$witness" record "$trial")
  test "$receipts" = "$(<"$trial.acks")"
  printf '%s\n' "$trial:1" "$trial:2" "$trial:3" | "$witness" verify "$trial"
  if printf '%s\n' "$trial:1" "$trial:3" | "$witness" verify "$trial"; then exit 1; fi
  if printf '%s\n' "$trial:1" "$trial:2" "$trial:4" | "$witness" verify "$trial"; then exit 1; fi
  if printf '%s\n' "$trial:1" "$trial:2" "$trial:3" "$trial:4" | "$witness" verify "$trial"; then exit 1; fi
  rm "$trial.acks"
  rmdir "$tmp"
)
```
