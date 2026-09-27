# THROWAWAY — hub commit ordering, not replica safety

Question: can a one-file hub preserve accepted bytes and competing candidates, recover an interrupted publication, and recognize the same request after a lost response? This narrows [Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26); it does not resolve it or adopt a production protocol.

The later [subtree lifecycle integration](subtree-lifecycle.md) reuses this probe's extracted durable object writer with the separate directory admission transaction. It supplies its own private whole-tree recovery gate; the one-file publisher below is not silently reused as a directory installer.

## Candidate ordering

1. Validate the synthetic request. Its stable identity binds the fixed path, expected revision, content digest (or deletion), and optional conflict being resolved. Neither device clocks nor human/agent identity chooses a winner.
2. Write candidate bytes outside Atlas, verify their SHA-256 digest, flush the file, rename to its immutable digest name, and flush the containing directory. Existing objects must match the digest. These are ordinary readable files, not database blobs.
3. In one Postgres transaction, lock the singleton hub head, check for an existing request receipt **before checking the current revision**, and reject an identity reused with different input. Otherwise either append a revision/update the head or retain a conflict, and store the outcome receipt in that same transaction. A valid resolution also marks its reviewed conflict resolved in this transaction. An already-resolved or stale review cannot apply again under a new identity.
4. Materialize the accepted head into the ordinary-file Atlas tree, flush the staged file, rename, and flush its directory. A deletion unlinks the tree entry and flushes the directory. Conflict-only changes do not advance the accepted revision.
5. Return the recorded outcome. Before serving after restart, repair the materialized tree from the committed head and verify its bytes. Recovery is idempotent; a receipt query or same-request retry finds the prior outcome, even when acknowledgement never arrived.

The database commits before tree publication, so a process crash can temporarily leave the tree behind the committed head. **The candidate requires a serving/recovery gate**, not an assertion that both resources changed atomically. Other Modules cannot bypass Sync and read its tree directly. Portable exit must finish recovery before handing over that tree. An error after SQL commit is an uncertain/committed-but-unavailable operation, not permission to say it was rejected or start a fresh mutation.

The hub has one logical writer, including recovery and tree publication. Its files are not independently editor-writable. SQL row locking orders admission; it does **not** prevent competing filesystem materializers from publishing out of order. The concurrent tests exercise SQL admission only; the harness serializes tree work. Production ownership/fencing remains unimplemented.

## Run

Requires Node 24 LTS and Docker or its Podman-compatible command. No npm packages, application scaffold, Effect/Drizzle replacement, exposed ports, host mounts, or real Store. Start this scratch database in a separate terminal (the experiment used the process manager):

```sh
docker run --rm --pull=never --name os-sync-commit-prototype \
  --label os.sync-safety=throwaway --network none \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=sync_prototype \
  --tmpfs /var/lib/postgresql \
  docker.io/library/postgres@sha256:4aabea78cf39b90e834caf3af7d602a18565f6fe2508705c8d01aa63245c2e20
```

The image must already be present; otherwise explicitly pull that digest first. This hub harness also accepts `SYNC_PROTOTYPE_CONTAINER_CLI=podman` with an existing Podman setup; use `podman` for the run/stop commands in that case. The default command remains `docker`. After final database startup, from the worktree root:

```sh
node --check prototypes/sync-safety/hub-commit.mjs
node prototypes/sync-safety/hub-commit.mjs
docker stop os-sync-commit-prototype
```

The harness checks the scratch label, uses only database `sync_prototype`, refuses an existing `probe` schema, and removes its own schema and synthetic temporary files at completion. It neither accepts a database URL nor accesses another container. Killing the harness itself can leave scratch files/schema; remove only its `os-sync-PROTOTYPE-hub-*` directory and this disposable container. Child SIGKILLs are expected assertions, not harness failures. Postgres uses a temporary in-memory volume deliberately: this measures process interruption, **not durable storage after host failure**.

## Checks and evidence boundary

`hub-commit.mjs` drives real ordinary files and `hub-commit.sql` through PostgreSQL's bundled `psql`; assertions fail the command. The one-file state is initial A, revision-checked edits B/C, and an explicit deletion tombstone. The scenarios cover:

- Stale competing edits, distinct conflict candidates, duplicate conflict retries, accepted-request retry after a later edit, changed-input identity rejection, stale manual resolution and re-resolution of a closed review.
- Concurrent SQL submissions from one base and concurrent duplicate requests: one accepted revision, not two.
- SIGKILL of the application child after bytes, SQL commit, tree staging, tree publication, and acknowledgement; repeated recovery/retry of edits, deletions and conflicts. Deletion has no tree-staging step.
- Injected precommit ENOSPC, a deliberately corrupt transfer, and a SQL error after mutation statements: no committed receipt/revision or success output; retry after repair.
- Injected tree-publication ENOSPC after SQL commit: the outcome remains accepted, but no acknowledgement is sent until recovery; retry does not make another revision.
- Damaged already-committed bytes: stop recovery, preserve the receipt and refuse acknowledgement until the fixture's original bytes are restored.
- Delete/edit in either order: preserve accepted deletion/content and the competing content/deletion intent.

Current/historical/candidate bytes and receipts are retained for the entire run. There is **no GC**, expiry, state-lost replica reconciliation, or retention-policy proof. Resolved candidates are not actually reclaimed. The in-memory temporary Postgres volume, file flush calls and SIGKILL tests do not establish host/power-loss, filesystem/controller durability, database-server crash recovery, actual disk exhaustion, failures at every syscall, or backup consistency.

This is a synthetic trusted-input harness with one fixed regular file, not a network API or a general path implementation. It omits directory/rename/subtree/case rules, replica bookkeeping, ordinary-editor pulls, offline reconciliation, Notes snapshot/feed, and production error/schema design. No Mac changes or independent reviewer findings are involved. The selected stack's integration checks remain separate.

## Recorded verification

[Captured output](hub-commit-results.txt): Node **24.20.0**, PostgreSQL **18.4**, Linux **6.18.36**. `node --check prototypes/sync-safety/hub-commit.mjs` and `node prototypes/sync-safety/hub-commit.mjs` exited **0**. The final harness passed 23 scenario groups, including 14 child-SIGKILL boundaries. A preceding run also passed before adding the later-head retry and postcommit capacity checks.

Later [macOS integration and Linux CLI reruns](lifecycle.md#macos-integration-and-container-cli-rerun) also passed these 23 groups with the unchanged hub protocol; that note records the existing Podman VM and cached image used on Mac.

Assertions were written alongside the probe, not as a prior failing suite. Two temporary mutated copies then exited **1** for the intended reasons: disabling the expected-revision comparison accepted a stale edit instead of retaining a conflict; moving SQL commit before byte staging violated the precommit-crash state assertion. The unchanged implementation remained the passing artifact. No mutant flag or alternate protocol is shipped. These negative controls check sensitivity to those two mistakes, not completeness of coverage.

The SQL schema/function are syntax-checked by executing them in the scratch database. Markdown relative-link/whitespace checks and `git diff --check` passed. This standalone `.mjs` probe has no configured TypeScript/lint/format gate or application dependency graph; full selected-stack gates, native checks and an independent review were not run.

## Grounding

The existing [Atlas-index stand-in](https://github.com/chenxin-yan/os/issues/6) established that filesystem and SQL success can separate but had no durable retry receipt. The accepted [Sync contract](../../docs/adr/0004-sync-semantics.md) requires the ordering/recovery evidence tested here. This probe reuses the earlier real-filesystem/child-SIGKILL style without treating its replica installer as a hub protocol.

- PostgreSQL 18 [row locks](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS) block competing writers until transaction end. Read Committed is used here.
- PostgreSQL 18 [asynchronous commit](https://www.postgresql.org/docs/18/wal-async-commit.html) distinguishes commit confirmation, WAL flushing and `fsync`; this run records `fsync=on`, and each transaction sets `synchronous_commit=on`.
- Bundled PostgreSQL 18.4 `psql --help` confirms `-X`, `ON_ERROR_STOP`, `--single-transaction` and `-f -`; the injected SQL error checks rollback rather than trusting stdout emitted before COMMIT.
- Node 24 [filesystem API](https://nodejs.org/docs/latest-v24.x/api/fs.html) supplies file writes, rename and `fsyncSync`; `node:crypto` verifies SHA-256 digests. Calling flushes is not verification of a particular filesystem's power-loss guarantee.
