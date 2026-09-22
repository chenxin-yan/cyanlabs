---
ticket: 7
title: "Research: file sync engines survey (build vs adopt)"
date: 2026-09-22
status: complete
sources_checked: primary docs/specs/repos/papers only; versions noted inline
---

# File sync engines survey (build vs adopt)

## Question

How do existing tools sync ordinary files across machines with a hosted authority (Pi/VPS), and what would we build vs adopt? Survey: Syncthing, rclone bisync, Mutagen, git-annex, S3-backed, Perkeep, Obsidian Sync, Unison, CRDT/OT file-sync work. Per option: conflicts, renames, deletes, case-only renames, interrupted transfers, exclusions, iOS, integrity, history, whether a server replica can be the authority.

## Summary

- Every mature engine reduces to the same skeleton (Unison states it explicitly): **scan → detect updates vs a remembered last-synced state (archive/shadow/snapshot) → drop false conflicts (both changed, now identical) → propagate to temp file → atomic rename → write back state**. Syncthing does it with version vectors + block hashes; rclone bisync with two saved listings; Mutagen with a last-agreed snapshot; git-annex with git merges.
- **Conflicts are never "solved", only made non-destructive**: rename loser to `X.sync-conflict-…`, `X.conflict1`, `X.variant-AAA`, `X (Conflicted copy …)`, `X.0.unison.bak`; Mutagen holds them out-of-band. Modify-vs-delete → modification wins everywhere except Mutagen `two-way-resolved`/Obsidian (last-mtime).
- **Renames are the weak spot** everywhere: bisync and Unison see delete+create (Unison: renaming a dir that holds ignored files *deletes them*); Syncthing reuses blocks but has no move op; only git-annex tracks moves natively. Kleppmann et al. show Dropbox/Drive both mishandle concurrent moves; the same paper notes a **leader-ordered design never needs undo/redo** — a single hosted authority makes tree CRDTs unnecessary.
- **Case-only renames** are unsolved or fatal in all: Syncthing refuses & reports; bisync `--fix-case` picks Path1; Obsidian Sync has a data-loss bug report; git `core.ignorecase` caveats.
- **iOS**: only Syncthing has an actively maintained open-source iOS client (Synctrain, commit 2026-09-20). Nothing else surveyed has one.
- **Server as authority**: Syncthing is peer-symmetric (a Pi is a hub, not an authority); bisync/Mutagen/Unison make the *invoking client* the controller and keep per-pair state (Unison explicitly recommends a star topology to avoid "spurious conflicts" from per-pair archives); S3 conditional writes (`If-Match`) give a true server CAS primitive; git-annex bare repo is a natural authority.
- **Recommendation: build** a small hub-authoritative engine, borrowing: Syncthing's temp-file/atomic-rename + block-hash integrity + NFC names; bisync/Unison snapshot-diff + `--max-delete`/empty-side safety + conflict-loser naming; Mutagen's safe/resolved modes; S3-style `If-Match` CAS at the server; Unison's "safe to interrupt at any moment" invariants; Kleppmann's "leader orders ops ⇒ no CRDT". Keep Syncthing as fallback/bootstrap.

## Findings

### 1. Syncthing (docs v2.1.0, checked 2026-09-22)

- **Transport/model**: BEP over TLS 1.3; each device publishes a *local model* (metadata + block hashes); union with highest version = *global model*; devices pull missing blocks from any peer. Blocks 128 KiB–16 MiB (power of two, <2000 blocks/file), SHA-256 per block. [BEP v1](https://docs.syncthing.net/specs/bep-v1.html)
- **Identity/versioning**: `FileInfo` carries a **version vector** (per-device counters), per-device monotonic `sequence` for delta index exchange, `deleted` tombstone, `modified_by`. Names always UTF-8 **NFC**, `/`-separated. [BEP v1](https://docs.syncthing.net/specs/bep-v1.html)
- **Conflicts**: only when content actually differs; older-mtime side renamed `<name>.sync-conflict-<date>-<time>-<modifiedBy>.<ext>`; equal mtime → tie-break on device ID; modify-vs-delete where delete wins → conflict copy kept. Conflict files are ordinary files and propagate. [syncing](https://docs.syncthing.net/users/syncing.html)
- **Renames**: no move op in protocol; renames are cheap only because blocks are reused locally by hash ("renaming a file will not cause a retransmission"). Moving between two shared folders re-downloads depending on scan order. [FAQ](https://docs.syncthing.net/users/faq.html)
- **Deletes**: tombstones in index; watcher delays deletes 1 min; `.stfolder` marker guards against "unmounted disk = everything deleted". [syncing](https://docs.syncthing.net/users/syncing.html), [FAQ](https://docs.syncthing.net/users/faq.html)
- **Case-only**: model is case-sensitive; a clash on a case-insensitive FS is reported as an error and **not synced**; which variant wins is "not predictable"; resolution is manual (since 1.9.0, to avoid overwrite data loss). [syncing](https://docs.syncthing.net/users/syncing.html)
- **Interrupted transfers**: never writes destination directly; `.syncthing.<name>.tmp` staged, hash-verified per block, kept 24 h for resume; peers advertise partial blocks via `DownloadProgress`. [syncing](https://docs.syncthing.net/users/syncing.html), [BEP v1](https://docs.syncthing.net/specs/bep-v1.html)
- **Exclusions**: `.stignore` glob patterns; Syncthing-internal names (`.stfolder`, `.stversions`, `.syncthing.*`) always ignored. [FAQ](https://docs.syncthing.net/users/faq.html)
- **Integrity**: SHA-256 every block on receipt; rehash on mtime/size/perm change; hourly full scan + FS watcher (10 s debounce). Pi CPU flagged as hashing bottleneck. [syncing](https://docs.syncthing.net/users/syncing.html), [FAQ](https://docs.syncthing.net/users/faq.html)
- **History**: per-device versioning (trashcan/simple/staggered/external) **only for changes received from other devices** — local edits are never archived. Default `.stversions`. FAQ: "not a great backup application". [versioning](https://docs.syncthing.net/users/versioning.html), [FAQ](https://docs.syncthing.net/users/faq.html)
- **Headless/API**: REST on GUI port with `X-API-Key`; `/rest/db/*`, `/rest/events`, `/rest/folder/versions`, config endpoints; systemd units shipped. [REST](https://docs.syncthing.net/dev/rest.html), [FAQ](https://docs.syncthing.net/users/faq.html)
- **Server as authority**: folder types `send-receive / send-only / receive-only / receive-encrypted`; a Pi can be always-on hub + untrusted encrypted replica, but the protocol is symmetric — no node "decides". [BEP v1](https://docs.syncthing.net/specs/bep-v1.html)
- **iOS**: no official client, "no plans"; FAQ points to open-source Synctrain and commercial Möbius. Synctrain embeds Syncthing in-process via gomobile, selective sync via `.stignore` `*` + `!/path`, on-demand block fetch; MPL-2.0; last commit 2026-09-20; v2.7 on App Store. Caveat: renames of selected files become delete+create under the `*` ignore. [FAQ](https://docs.syncthing.net/users/faq.html), [sushitrain](https://github.com/pixelspark/sushitrain)

### 2. rclone bisync (rclone ≥1.71 "released from beta"; docs checked 2026-09-22)

- **Algorithm**: "Dual Shadow" (Fraser) — keep prior listings of Path1/Path2 in `~/.cache/rclone/bisync`; each run lists both sides, classifies New/Newer/Older/Deleted per side vs its own prior listing, applies cross-wise, saves new listings. Cron-driven; no watcher. Derived from rclonesync-V2. [bisync](https://rclone.org/bisync/)
- **Conflicts**: = new/changed on both sides AND not currently identical (identical content is not a conflict since v1.64). Default keep both `file.txt.conflict1/.conflict2`; `--conflict-resolve newer|older|larger|smaller|path1|path2`; `--conflict-loser num|pathname|delete`; suffix supports date templates. Modify-vs-delete: modified side wins (file restored). [bisync](https://rclone.org/bisync/)
- **Renames**: none natively — directory rename = delete-all + copy-all on other side (benchmark: 50-file dir move = 421 s vs 33 s). `--track-renames` (v1.66) fixes transfer but renamed files still count against `--max-delete` (default 50 % abort). [bisync](https://rclone.org/bisync/)
- **Case/unicode**: since v1.66 not fatal; `--fix-case`, `--ignore-case-sync`, `--no-unicode-normalization`; with `--fix-case` Path1 name wins. [bisync](https://rclone.org/bisync/)
- **Interruptions**: critical error → listings renamed `.lst-err`, hard lockout until `--resync`; `--resilient --recover --max-lock 2m` gives unattended recovery from a "backup listing"; `--inplace` on local/sftp risks partial files propagating back. Graceful shutdown on SIGINT. [bisync](https://rclone.org/bisync/)
- **Exclusions**: rclone filter file; any change forces `--resync` (MD5 of filter file stored) to avoid mass-delete. `--check-access` canary files. [bisync](https://rclone.org/bisync/)
- **Integrity**: default size+modtime; `--compare size,modtime,checksum`; content change without mtime/size change is invisible without checksum. `--check-sync` compares listing snapshots only, not real files. [bisync](https://rclone.org/bisync/)
- **History**: `--backup-dir1/2` move overwritten/deleted files aside; conflict renames not counted as deletes. [bisync](https://rclone.org/bisync/)
- **Server as authority**: no — symmetric; the *invoking* machine owns state files; two laptops each bisync-ing to the same server path are two independent state pairs. S3 backends listed as "not tested recently / known issues" (`TestS3Rclone`). [bisync limitations](https://rclone.org/bisync/#limitations)
- **iOS**: none.

### 3. Mutagen (docs checked 2026-09-22)

- **Algorithm**: three-way merge against last agreed-upon snapshot; rsync-style delta transfer; watcher-triggered cycles (scan → reconcile → stage → apply). [synchronization](https://mutagen.io/documentation/synchronization/)
- **Modes**: `two-way-safe` (default; auto-resolve only when no data loss — modification beats deletion; unresolved conflicts held in session state, listed via `mutagen sync list`, no conflict files created), `two-way-resolved` (alpha wins everything), `one-way-safe`, `one-way-replica`. Manual resolution = delete the losing side. [synchronization](https://mutagen.io/documentation/synchronization/)
- **Staging**: files staged in `~/.mutagen` (or neighboring/internal temp dir) then atomically relocated. [staging](https://mutagen.io/documentation/synchronization/staging/)
- **Exclusions**: gitignore-like (doublestar), `--ignore-vcs`; global ignores frozen into a session at creation; a type-changing ignore (`name/`) can propagate a delete. [ignores](https://mutagen.io/documentation/synchronization/ignores/)
- **Server as authority**: no — local daemon is controller; remote is a passive endpoint (SSH/Docker). `two-way-resolved` with server as alpha approximates "server wins", but multi-client fan-in is N independent sessions. Sync root cannot span filesystems. [synchronization](https://mutagen.io/documentation/synchronization/)
- **iOS**: none. Renames/case: not documented (see Open questions).

### 4. Unison (manual from `master`, © 1998-2023; checked 2026-09-22)

- **Update definition**: a path is *updated* iff its contents differ from the last successfully-synchronized contents recorded in the per-replica *archive*; mtime is irrelevant ("touching a file… will not be recognized as an update"); Unix impl uses inode+mtime as a fast pre-filter then fingerprints. Clock skew between hosts is irrelevant by design. [unison-manual.tex](https://raw.githubusercontent.com/bcpierce00/unison/master/doc/unison-manual.tex)
- **Conflict definition**: updated in one replica AND it-or-a-descendant updated in the other AND contents differ. Default action: propagate nothing; user picks `<`/`>`/skip. False conflicts (both changed, now equal) silently marked synced. [unison-manual.tex](https://raw.githubusercontent.com/bcpierce00/unison/master/doc/unison-manual.tex)
- **Reconciliation stages**: (1) archive vs replica on each host → updated paths; (2) drop false conflicts; (3) present plan; (4) each action = transfer to temp file then atomic move; (5) write archives. [unison-manual.tex](https://raw.githubusercontent.com/bcpierce00/unison/master/doc/unison-manual.tex)
- **Invariants**: at every moment each path has either original or correct final contents; archive is either unchanged or advanced only for successfully-synced paths ⇒ "safe to interrupt Unison at any time"; exception: file↔directory type swaps leave `DANGER.README`. Missing archives ⇒ treat last state as empty (one-sided files propagate, two-sided differing files conflict). [unison-manual.tex](https://raw.githubusercontent.com/bcpierce00/unison/master/doc/unison-manual.tex)
- **Topology**: pairs only; separate archive per pair; for >2 machines the manual prescribes a **star with one hub** to avoid "spurious conflicts". Server side is a passive `unison -server` over ssh; socket daemon serves one client at a time. [unison-manual.tex](https://raw.githubusercontent.com/bcpierce00/unison/master/doc/unison-manual.tex)
- **Renames**: seen as delete + create; renaming a directory containing *ignored* files deletes those ignored files on the other side. Hard links not understood. [unison-manual.tex](https://raw.githubusercontent.com/bcpierce00/unison/master/doc/unison-manual.tex)
- **History**: `backups` flag leaves `file.0.unison.bak`. iOS: none. GPL-3.

### 5. git-annex (site checked 2026-09-22)

- **Model**: git tracks tree; annexed content is content-addressed keys outside git objects; `git annex sync` = commit → pull → push; content moves only with `--content`; rsync over ssh. [git-annex-sync](https://git-annex.branchable.com/git-annex-sync/)
- **Topology/authority**: `synced/<branch>` drop-point branches let any connected graph converge; a bare server repo + preferred-content groups = full-content authority. [sync](https://git-annex.branchable.com/sync/)
- **Conflicts**: automatic resolution keeps both as `foo.variant-AAA`/`foo.variant-BBB` (suffix = MD5 of key) chosen so two repos resolving the same conflict don't re-conflict. [automatic conflict resolution](https://git-annex.branchable.com/automatic_conflict_resolution/)
- **Renames**: native (git tree move; key unchanged → no retransfer). Deletes: git.
- **Interrupted**: content keys atomic; git push non-fast-forward under concurrent pushes fails and is *not* auto-retried by design. [git-annex-sync comments](https://git-annex.branchable.com/git-annex-sync/)
- **Daemon**: assistant (inotify, auto-commit); `sync --content` scans all files each run ("slow" at ~2 000 files per maintainer). [sync comments](https://git-annex.branchable.com/sync/)
- **History**: full git history + old keys until `unused`/`dropunused`. **iOS**: none. Cost: every synced folder is a git repo with symlinks/pointer files — hostile to ordinary apps; case-insensitivity issues inherited from git.

### 6. S3-backed (rclone → S3; object versioning as history) (AWS docs checked 2026-09-22)

- **Versioning**: bucket-level, irreversible (suspend only); each overwrite = full new version (billed as whole objects); DELETE = delete marker becomes current; prune via Lifecycle `NoncurrentVersionExpiration`. [S3 Versioning](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html)
- **Conditional writes**: `If-None-Match: *` (create-only) and `If-Match: <ETag>` (CAS) on PutObject/CompleteMultipartUpload/CopyObject → `412` on loss; races with delete → `409`/`404`; in-flight multipart uploads invisible to the check; bucket policy can enforce. SigV4 required. [conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)
- **Inference**: S3 + versioning + `If-Match` is a sufficient *server-authoritative per-file CAS*: read ETag → edit → PUT `If-Match`; 412 = conflict, both versions already retained. Cost: no rename (copy+delete), no dirs, keys are raw case-sensitive bytes, client still needs a shadow index to see deletes/renames, and all sync semantics live in the client (bisync's limits apply). MinIO/Garage on the Pi are S3-compatible but conditional-write support is per-implementation (Open question).
- **iOS**: none without an app.

### 7. Perkeep (ex-Camlistore) (overview page last updated 2013-06-12; checked 2026-09-22)

- Content-addressed blobs; no overwrite, no delete ("GC coming later"); mutable objects = permanode + timestamped GPG-signed claims ⇒ history intrinsic, replication "without versioning or conflict resolution issues". [overview](https://perkeep.org/doc/overview)
- Explicitly anti-folder-sync: "If I have to have a complete copy of my data locally, or… 'choose which folders' to sync, that's broken"; POSIX view is a caching FUSE mount synthesized from search. [overview](https://perkeep.org/doc/overview)
- Fit: design lesson (immutable blobs + signed claim log), not a product; iOS app stale; renames/case irrelevant to its model.

### 8. Obsidian Sync (help docs checked 2026-09-22; closed, hosted — behavioural reference only)

- **Conflicts**: Markdown → merged with Google diff-match-patch; all other types (incl. canvas) → last-modified-wins; settings JSON → local keys over remote. Since 1.9.7 per-device option "Create conflict file" → `name (Conflicted copy <device> YYYYMMDDHHMM).md` containing the **local** side, original keeps remote. Docs warn auto-merge "may… create duplicate text or formatting problems". [troubleshoot](https://help.obsidian.md/sync/troubleshoot)
- **Documented data-loss edge**: note created locally then remote version arrives within minutes → remote kept, local discarded (recover via File recovery). "Rejected server change" = remote older than local → local kept. [troubleshoot](https://help.obsidian.md/sync/troubleshoot), [messages](https://help.obsidian.md/sync/messages)
- **Illegal names**: files the receiving OS can't store are **skipped** (not renamed); reserved chars, trailing space/dot, Windows device names listed; a restore on one device can be re-deleted by another device holding an illegal name. [messages](https://help.obsidian.md/sync/messages)
- **Case-only renames**: undocumented in help. Forum bug (Nov 2022, tagged data-loss/critical, moved to bug graveyard May 2023): `Notes`→`notes` folder rename reverted by Sync and files deleted on macOS. [forum](https://forum.obsidian.md/t/sync-does-not-handle-case-differences-in-path-filename-rename-deleting-files-during-sync/47768)
- **Deletes**: cloud "Files on-demand" placeholders are read as deletions and propagated to the remote vault. Syncs only while app runs; activity log not persisted. [faq](https://help.obsidian.md/sync/limitations), [messages](https://help.obsidian.md/sync/messages)
- **History/authority**: server-side history 1 mo (Standard) / 12 mo (Plus), attachments 2 wk, counts toward 100 GB; per-file 5 MB / 200 MB. Remote vault is single authority; E2E encrypted; headless client exists. [faq](https://help.obsidian.md/sync/limitations)

### 9. CRDT / OT file-sync work

- **Kleppmann, Mulligan, Gomes, Beresford — "A highly-available move operation for replicated trees" (IEEE TPDS 2021)**: one `Move(t, parent, meta, child)` op covers create/rename/move/delete (delete = move to trash); apply = undo ops with timestamp > t, do, redo; cycles resolved by dropping the higher-timestamped op; same-name siblings retained and must be disambiguated by the app (append replica ID). Isabelle-verified. Experiments: **Dropbox duplicates** subtrees on concurrent moves; **Google Drive** enters a permanent error state on concurrent cyclic moves. Stated trade-off: with a **leader ordering ops (state-machine replication) the algorithm "never needs to undo or redo… because they are never applied out-of-order"** — ~4× throughput, but no offline writes. [move-op.pdf](https://martin.kleppmann.com/papers/move-op.pdf)
- No surveyed *production* open-source file synchronizer uses a tree CRDT; Syncthing uses version vectors (per-file, no move op); git-annex uses git merges. Text CRDTs (Automerge/Loro class) address *content* merge — what Obsidian approximates with diff-match-patch — not tree sync. (Inference from the above.)

## Comparison table

| Dimension | Syncthing | rclone bisync | Mutagen | Unison | git-annex | S3 + versioning | Perkeep | Obsidian Sync |
|---|---|---|---|---|---|---|---|---|
| Conflict handling | rename older side `.sync-conflict-…`; propagates | both renamed `.conflict1/2` or policy winner | held in session state; `resolved` = alpha wins | shown, no default; user picks | both kept `.variant-XXX` | client's job; `If-Match` 412 | none needed (append-only) | md merge / last-mtime; opt. conflict file |
| Renames | block reuse, no move op | delete+copy; `--track-renames` | not documented | delete+create (ignored children lost) | native (git) | copy+delete | n/a | undocumented |
| Deletes | tombstones; `.stfolder` guard; 1 min delay | listing diff; `--max-delete 50%`; empty-side refusal | 3-way; mod beats delete | archive diff; ABSENT token | git | delete marker | none | propagates; placeholders = deletes |
| Case-only rename | refused, reported, manual | `--fix-case` → Path1 | not documented | not documented | git `core.ignorecase` | keys are bytes | n/a | 2022 data-loss report |
| Interrupted transfer | temp + per-block hash, resume 24 h | lockout unless `--recover/--resilient` | stage dir + atomic move | temp + atomic; "safe to interrupt" invariant | atomic keys; push may fail | multipart; conditional complete | blob atomic | not documented |
| Exclusions | `.stignore` | filter file (change ⇒ `--resync`) | gitignore-like, frozen | `ignore` prefs | `.gitignore` | client | n/a | selective sync |
| iOS | Synctrain (OSS, active), Möbius | none | none | none | none | none w/o app | stale | yes (official) |
| Integrity | SHA-256 per block | size/mtime; opt. checksum | rsync deltas | fingerprint (content, not mtime) | key hash, `fsck` | ETag/x-amz-checksum | content hash | not documented |
| Versioned history | remote-origin changes only | `--backup-dir` | none | `.unison.bak` | git + old keys | every version | intrinsic | 1–12 mo |
| Server = authority | no (symmetric) | no (client state) | no (client controller) | no (client; star advised) | yes (bare repo) | yes (ETag CAS) | yes | yes (hosted) |
| Headless/API | REST + events | CLI/rc | CLI daemon | CLI/ssh | CLI | HTTP | HTTP | headless client |
| Licence | MPL-2.0 | MIT | MIT | GPL-3 | AGPL/GPL | vendor API | Apache-2.0 | proprietary |

## Recommendation under the autonomy rule

**Adopt only where building is infeasible.** Nothing here is infeasible to build, and every adopt path costs a core value:

- **Syncthing** is the only credible adopt: transport, integrity, iOS (Synctrain), headless REST today. But it is peer-symmetric: the hub cannot be the *authority*, local edits are never versioned, conflict policy is fixed (older-mtime loses), case clashes halt, and the index DB is opaque to our Effect services. We would be building the OS *around* Syncthing's model. **Keep as fallback / bootstrap**: run it hub-mode on the Pi while our engine matures; our engine can treat a Syncthing folder as a receive-only source.
- **rclone bisync / Unison**: best *references* for the snapshot-diff algorithm and its safety rails (max-delete, empty-side refusal, interrupt invariants), but client-owned per-pair state, weak renames, cron/interactive. Not engines to embed.
- **Mutagen**: nicest conflict *policy* model (safe vs resolved), but controller-at-client and no fan-in. Reference only.
- **git-annex**: right authority shape, wrong UX (git repos, pointer files, no iOS).
- **S3/Perkeep**: primitives, not products. S3 `If-Match` and Perkeep's append-only claim log are patterns to copy into our own hub.

**Decision: build.** The requirement set (hosted authority + versioned history of *all* changes + pluggable conflict policy + iOS via our own app + Effect/TS integration) is exactly what every adopt candidate lacks, and Kleppmann et al. show a leader-ordered design sidesteps the genuinely hard distributed-tree problem. Transport/hash/atomic-write is the easy, well-trodden part.

### Minimum viable design (drawn from the survey)

**Topology**: star (Unison's advice, made mandatory). Hub (Pi/VPS) is the single authority and total-orders every mutation (Kleppmann §5.2: leader-ordered ⇒ never undo/redo). Clients are replicas with offline queues; no client-to-client sync.

**Hub data model** (SQLite):
- `blob(hash sha256 PK, size, stored_at)` — content-addressed; chunk at Syncthing sizes (128 KiB–16 MiB power-of-two, <2000 chunks) so partial uploads resume and renames cost zero bytes.
- `node(id ulid PK, kind file|dir|symlink, deleted_at)` — stable identity across renames (git-annex/Kleppmann: identity ≠ path).
- `rev(id PK, node_id, seq BIGINT UNIQUE, parent_id, name_nfc, blob_hash, mtime, mode, device_id, prev_rev_id, created_at)` — append-only; `seq` = hub global sequence (Syncthing `sequence`/delta index); `prev_rev_id` gives Perkeep-style intrinsic history for *every* change including local ones (fixes Syncthing's blind spot).
- `device(id, name, last_ack_seq)` — cursors for `GET /changes?since=seq`.

**Write protocol** (S3-style CAS): `PUT /node/{id}` with `If-Match: <base_rev_id>` (or `If-None-Match: *` to create at a path). Hub: base == current → new rev, 200 + seq; else 412 + current rev → client applies **conflict policy**:
- default `keep-both`: loser written as `<name>.conflict-<device>-<YYYYMMDD-HHMM><ext>` (bisync/Syncthing naming; ordinary file, propagates).
- `newer|hub|device` (bisync/Mutagen modes) per folder or glob. 3-way text merge for `*.md` deferred — Obsidian's own docs flag its failure mode.
- modify-vs-delete: modification wins (universal default).
- concurrent same-name create: hub rejects the second with 412 → keep-both rename (Kleppmann §3.5).
- "both changed, now identical" (Unison/bisync false-conflict rule): compare blob hash before declaring conflict.

**Names**: hub stores NFC, case-*preserving*; UNIQUE on `(parent_id, lower(name_nfc))` so a case-only rename is a *rename of the same node*, never a second node — kills the Syncthing/Obsidian failure class. Reject Windows-illegal names at the hub with a typed error; never silently skip (Obsidian anti-pattern).

**Client**: watcher (debounce ~10 s; deletes delayed ~60 s, Syncthing) + periodic full scan; local SQLite shadow of `rev` = Unison archive; content-based update detection with mtime/size as pre-filter only (Unison); rehash on change; **stage in `.<app>/tmp` → fsync → atomic rename**; never write in place. Unison invariant as a test: kill -9 at any point ⇒ every path is original-or-final, shadow only advances for finished paths. Safety rails (bisync/Syncthing): refuse > N % deletes per cycle without confirmation; missing folder marker ⇒ "unmounted", not "deleted"; empty side never wipes the other.

**Exclusions**: gitignore syntax (Mutagen/doublestar); apply exclusions to *both* old and new snapshot before diffing so ignore-file edits never become deletes (bisync's forced-resync + Unison's ignored-children loss).

**History/restore**: `GET /node/{id}/revs`, `GET /blob/{hash}`; retention = staggered (Syncthing buckets 30 s/1 h/1 d/1 wk) + GC of blobs unreferenced by any retained rev.

**iOS**: thin client over the same HTTP API (list / pull-on-demand / push with `If-Match`) — the Synctrain pattern without full-tree sync. "Sync while open" is acceptable (Obsidian does the same).

**Explicitly deferred**: tree CRDT / offline concurrent directory moves (hub serialises; same-dir concurrent move → keep-both by path, documented); text 3-way merge; E2E encryption at hub (Syncthing receive-encrypted / Obsidian) — unnecessary while the hub is our own box.

## Open questions

1. **Mutagen renames/case**: fetched docs do not state rename detection or case-insensitive handling; read `pkg/synchronization/core` before citing.
2. **S3-compatible on-prem**: does MinIO/Garage/SeaweedFS honour `If-Match`/`If-None-Match` on PUT and CompleteMultipartUpload? Only relevant if the hub is backed by an object store rather than local disk.
3. **Obsidian case bug status**: thread closed to "bug graveyard" 2023-05 with no visible fix; if importing an Obsidian vault, test case-only renames end-to-end.
4. **Unison `prefer`/`force`/`backup` preferences**: only the Basic Concepts + Invariants sections were read; the Reference Guide may hold further policy knobs worth mirroring.
5. **Syncthing `receive-encrypted` sidecar**: whether running Syncthing untrusted-mode on the Pi alongside our hub buys cheap peer transport or just doubles state. Decide after MVP.
6. **Hashing on the Pi**: Syncthing FAQ flags Pi SHA-256 as the bottleneck; hash on client only (hub trusts + spot-checks) vs both sides is a calibration knob to leave in.
7. **Text merge**: ship conflict-file-only first (Obsidian 1.9.7 option); revisit diff-match-patch/CRDT auto-merge for `*.md` once conflict frequency is measured.
