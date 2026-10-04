# THROWAWAY — current incoming-journal retirement and capacity

Question: can the **current** [incoming journal](incoming-journal.md) apply the owner-accepted snapshot-based retirement policy (main's ADR-0004: configurable seven-day grace from durable local completion, reset by durably captured changes) to its held originals without losing captured work, and what does that cost in storage? Extends the journal and the one-file [retirement probe](retirement.md); no new installer, queue or journal store. **Candidate mechanism only; not a selected Sync protocol.**

## Mechanism

All in [incoming-journal.py](incoming-journal.py); retirement state lives inside each operation's existing `journal.json`.

- **Completion time.** `finish()` writes `completedAt` in the same atomic save that marks the journal `complete`, after the touched baseline merge. A crash before then completes later with the recovery time; planning/displacement never starts grace. Completed journals are never resumed, so replay never resets `completedAt`. `pull` takes an optional injected `now`; without it the real clock (`int(time.time())`) is read at completion.
- **Explicit `retire` cycle**, no timer. Guards first: `now`/`grace` must be non-negative integers (grace > 0), checked before any I/O (`clock-review`, `grace-review`); then the existing root identity, config digest and baseline guards (`root-review`, `config-review`, `baseline-review`); then `state/recovery-pin` (the existing active-recovery pin pattern) stops every original (`pinned-recovery`). Per journal:
  - `planned`/`held`/`published`/`cancelled` → `pinned-incomplete`; age never implies completion.
  - `complete` without an integer `completedAt` (legacy) → `completion-review`. No migration from mtimes or the baseline.
  - `now` before `completedAt` or the last recorded change → `clock-rollback-review`.
  - Shared observation (`observe_held`, also used by `collect`): first `frozen()` verifies every already-recorded snapshot and request, so nothing missing can be silently recreated by capture; then one no-follow scan of the held tree through the existing collector `capture()`: changed files become the existing stable `op:entry:digest` held-requests at their **pre-install** version; with `snapshot`, unchanged files are also kept in `state/captures/<sha256>`. New, replaced, missing, symlinked or excluded (`.git`) material stops (`held-review`, `unsupported-kind`, `excluded-review`) and survives.
  - `frozen()` verifies every recorded snapshot and every request of this journal: request bytes equal their reconstruction from the journal, no recorded request disappeared, and each capture still hashes to its name (`request-review`, `capture-missing-review`, `capture-corrupt-review`).
  - Before a changed observation's bytes or request are written (digest differs from the recorded observation), an `observing` marker (the cycle's `now`) is committed to the same journal. `frozen()` then runs again over the new evidence; any newly adopted request file and the `held-requests/` directory are fsynced **before** the journal records the adoption. The record is updated with `changedAt = now` and the marker cleared in one save when an observed digest differs (including A→B→A and returns to the installation bytes) **or** an `observing` marker survives from an interrupted cycle — even one that reused an existing request and was then reverted. Unchanged cycles write no marker and do not reset grace.
  - `collect` runs the same observation (without snapshotting unchanged files) and records it, so a collect-only capture followed by a revert still restarts grace. Before settlement, capture or any write, both `collect` and `retire` reject a clock behind `completedAt`, the recorded `changedAt` or a pending `observing` marker (`clock-rollback-review`, state unchanged). Legacy journals without an integer `completedAt` are handled separately: `collect` still captures bytes/requests (old behavior) but records no marker or timing, and `retire` stops with `completion-review`. Otherwise `collect` output strings are unchanged. `collect` takes an optional injected `now` (stdin `{"now": int}`); the Node bridge `collect(replica, hub, fault, now)` forwards it and old calls still send nothing (real clock).
  - `keep()` flushes the capture file and its directory on every call, including when it reuses an existing verified blob, so an interrupted rename or failed directory flush is completed before retirement relies on it.
  - Before grace → `waiting`. After grace: persist `phase: retiring`, then per leaf (files first, then deepest-first directories): descriptor-relative no-follow walk with ancestor identity pins, final stable read matching inode and snapshotted digest, persist an `unlinking` marker with the entry's `[dev, ino, size, mtime_ns, ctime_ns]`, `unlinkat`/empty-only `rmdir`, fsync the parent, record it in `removed`. Then `phase: retired`.
  - Restart: a surviving original is rescanned and, if changed, captured and deferred. Only the one in-flight marked name may be absent without a progress record; if absent, its pinned parent is fsynced **before** the recovered removal is recorded; if present it must match its fingerprint, so a recreation is never adopted even when it reuses the unlinked inode number (observed on ext4 in this run).
- **Kept forever:** journals (installation receipts), captures, held-requests, held-outcomes. Unresolved/conflicted requests do not pin their already-snapshotted original. `collect` skips names recorded as retired, so partial or finished retirement is not reported as loss, and its existing output is otherwise unchanged. The existing Node `collect` bridge in [incoming-journal.mjs](incoming-journal.mjs) still admits held-requests from `state/captures` after retirement.

### Interfaces for independent checks

| Boundary | Exact form |
| --- | --- |
| Worker CLI | `python3 -B incoming-journal.py retire <fixture> [fault]`, stdin `{"now"?: int, "grace"?: int}`. Absent `now` = real clock; a present `null` (Node serializes `NaN` as `null`) = `clock-review`. Absent `grace` = `604800`. Prints `{journalId: status}` or `{"*": status}`. |
| Worker CLI | `pull` accepts optional `"now"` in its existing stdin message; behavior without it is unchanged except `completedAt` is recorded. |
| Python | `retire(base, now=None, grace=GRACE, fault="")`, `pull(..., fault="", now=None)`, `collect(base, now=None, fault="")` (same capture statuses; added clock and recorded-evidence review stops), `capture(...)` returns `(status, scan)`. |
| Worker CLI | `collect <fixture> [fault]`, optional stdin `{"now": int}`; empty stdin = real clock (existing callers). |
| Faults | SIGKILL points `observe-intent` (marker committed), `capture-renamed`, `retire-snapshot` (bytes+request durable, observation unrecorded; collect too), `retire-recorded`, `retire-intent`, `unlink-intent`, `unlinked-unflushed`, `rmdir-unflushed` (after unlink/rmdir, before parent fsync), `leaf-unlinked`, `leaf-recorded`, `dir-removed`, `dir-recorded`, `retired`; injected `capture-capacity` / `journal-capacity` (ENOSPC), `capture-dir-fsync` and `request-dir-fsync` (EIO), `edit-before-final-read`, `git-at-rmdir`. |
| Harness | `node incoming-retirement.mjs` (DB-free suite), `--workload` (storage measurements), `--db` (parent-run Postgres handoff; pulls from the DB hub's `objects/`). `incoming-journal.mjs` changed only to forward an optional capture clock. |

## Coverage

[incoming-retirement.mjs](incoming-retirement.mjs) runs real worker processes on synthetic hub snapshots with a 10-second injected grace unless stated:

- Narrow edit, delete, known-ID move and creation (no original): actual original inodes held until eligible; Atlas siblings/ancestors keep inodes; receipt replay after retirement leaves a newer save alone.
- Whole-owner cross-root replacement (two roots, nested and empty directories) and whole-directory deletion: leaves then empty directories only.
- Completion at each of 8 pull SIGKILL points for file and whole-owner paths; legacy/invalid `completedAt`; successive installations with independent grace; cancelled and occupied journals stay pinned.
- Collect-only capture then revert; SIGKILL after capture bytes/request but before the observation record (via collect and via retire) then revert, both for a first request and for a repeated observation reusing an existing request (A100, B101, A102, B109, revert, retire 112), and the mirrored interrupted baseline reversion (A100, B101, A109, crash, B again, retire 111); collect rollback rejected before writes; legacy collect; interrupted capture rename and failed capture/request-directory flushes; missing current capture/request while their bytes are still current. A test-only wrapper logs each `fsync`'d descriptor's `(dev, ino)` from the unchanged worker and asserts the order: reused capture blob/directory, adopted request file/directory, and a recovered unlink's parent are each flushed before the operation directory flush that commits `journal.json`.
- Late descriptor writes A→B→A, repeated unchanged scans, synthetic unresolved outcome not pinning the original, capture/request integrity, injected capacity, root/config/baseline/recovery-pin guards, invalid and rolled-back clocks.
- SIGKILL at every retire boundary with fresh-process recovery; changed original after intent; recreated in-flight leaf on a reused inode; late new file/`.git`/symlink/atomic replacement in held trees; `.git` created at `rmdir`; change before the final read; real-clock default and the 604800-second default grace.

**Accepted limit, not a preservation success:** a write through a descriptor still open on a retired original lands only in the unlinked inode (`nlink 0`) and is lost when the handle closes (labelled `LIMIT`). The last-check/unlink window and mmap writes remain the limits demonstrated in [retirement.md](retirement.md).

## Parent verification

**617 passing scenario groups across twelve suites on each host**, plus thirteen independent parent probes on each host and a storage workload on each. The new retirement suite contributes **55 filesystem groups and one real-PostgreSQL handoff group**. These are bounded prototype checks, not protocol selection or production acceptance.

| Suite | Linux | Mac |
| --- | ---: | ---: |
| Current incoming retirement | 55 | 55 |
| Known-ID file moves | 163 | 163 |
| Tombstone validation | 28 | 28 |
| File deletion | 91 | 91 |
| File creation | 82 | 82 |
| Stationary files | 38 | 38 |
| Earlier one-file retirement | 18 | 18 |
| Directory primitive/journal | 35 | 35 |
| Directory deletion | 32 | 32 |
| Current retirement, real hub | 1 | 1 |
| Incoming journal, real hub | 44 | 44 |
| Scan/incoming, real hub | 30 | 30 |

Four separately labelled retirement `LIMIT` cases and the linked-Git-worktree `COUNTEREXAMPLE` also ran on each host; they are **not** included as preservation passes above. Historical harness footer caveats remain in the output; command metadata identifies the current platform and execution scope.

- [Linux evidence and final source review](incoming-retirement-linux.txt): Node24.20.0, Python3.13.15, Linux6.18.36, ext4. Nine filesystem suites plus workload exited 0 (165 seconds); three serial database suites exited 0 (214 seconds). Thirteen unchanged parent probes passed. The labelled disposable database's scratch schemas were absent before it was stopped.
- [Mac evidence](incoming-retirement-macos.txt): native Darwin23.6.0 arm64/Python3.13.15. The owner approved restoring missing Node24.20.0 **only in the disposable run directory**, using the official Darwin arm64 archive checked against its HTTPS SHA256 manifest (`b7bf7707070b950ba1ec5f1af3bb6de0f2b1962c5033973d94068ab021ef3014`). System packages/default Node were untouched. Nine filesystem suites plus workload passed on a new owner-approved case-sensitive APFS image (243 seconds); all thirteen parent probes separately passed on default case-insensitive APFS. Probe copies changed only the path used to load the shared fixture, not assertions.
- Mac PostgreSQL18.4 ran in the **existing Linux VM**, not natively. Client5.8.7/server5.6.0 stayed unchanged. Each database suite used a fresh owned container, serially; `fsync` and `synchronous_commit` were on. The new database test exited 0, but the wrapper then exited 1 because it mistook empty Podman `storage-run-501/{containers,libpod}` directories for fixture residue. The raw failure is retained. The wrapper was narrowed to allow only those empty runtime directories, and the other two suites then passed (337 seconds). **No test was retried**, and no Podman retry shim, VM restart or host change was used.
- Cleanup verified fixture absence and no remaining named test container, detached the owned APFS image, and removed the run directory, downloaded runtime and archive. The initial wrapper failure and its narrow correction remain in the Mac evidence.
- All **29 runtime source hashes** matched the Linux-tested manifest on Mac. Source review found no remaining issue in the corrected seam. Fsync ordering is observed for three recovery paths; this does not certify hardware flush guarantees or power-loss durability.

### Failures that changed the mechanism

[Negative evidence](incoming-retirement-negative.txt) preserves the real failing runs, not just later greens. Initial review exposed missing grace updates, missing recovery flushes, silently recreated recorded evidence, a wrong DB fixture object path and overbroad allocation labels. A first correction passed broad Linux gates but still failed repeated-content interruption, rollback-before-write and recovered-request durability probes. A second correction passed its 53 groups but missed the mirrored return-to-baseline branch. Work stopped under the two-fix rule; the owner explicitly approved one targeted correction. The parent added the missing observation hook and two regressions: both fail on the preceding worker (`retired` instead of `captured`) and pass on current sources.

All thirteen independent parent probes then passed unchanged on Linux and Mac. Two focused Linux mutants—omitting the observation-intent commit and omitting the adopted-request directory flush—each failed the intended parent assertion. Their child Python exit was 1; the expected-failure wrapper's exit 0 is **not** a passing safety test.

### Storage workload (`--workload`, rerun on both hosts with final runtime sources)

Fixed owner `Proj/` of 32 × 64 KiB files (2 MiB), 6 pulls each changing one file's bytes; structural mode also adds an empty folder per pull (whole-owner fallback). Then 2 observed late writes to held originals, one snapshot cycle, and one retire cycle after grace. Bytes are logical sizes; allocated is `st_blocks × 512` of regular files only. "Unique regular-file allocated" counts each regular-file inode once across `atlas/` and `state/`; it excludes directories and filesystem overhead, does not account for shared extents across inodes, and is not physical capacity. Write volume is the sampled worker processes' Linux `/proc/self/io` `wchar` (all `write()` bytes: payload, journals, captures and JSON stdout), not device writes. Only pull, snapshot and retirement calls are sampled; late-collect writes are not measured, so this is not total workload write amplification.

| Measure | Isolated saves | Structural fallback |
| --- | ---: | ---: |
| Pull `wchar` / changed payload (6 × 64 KiB) | 464,490 B / 393,216 B = **1.18×** | 13,113,231 B / 393,216 B = **33.35×** |
| Held originals after pulls | 6 files, 393,216 B | 192 files, 12,582,912 B |
| Captures before grace (after snapshot cycle) | 6 files, 393,216 B | 38 files, 2,490,368 B |
| Journals + baseline + requests before grace | 16,166 B (40,960 allocated) | 159,076 B (188,416 allocated) |
| Snapshot cycle `wchar` | 270,309 B | 2,509,693 B |
| Retire cycle `wchar` | 33,383 B | 11,125,154 B |
| Held after retirement | 0 | 0 |
| Unique regular-file allocated, before grace → after retirement | 2,949,120 → 2,555,904 B allocated | 17,383,424 → 4,804,608 B allocated |

Live Atlas stayed 37 files / 2,097,177 B; staged leftovers and outgoing objects were 0. Both late-capture candidates' bytes remained after retirement. The Mac run matched the table's logical and regular-file allocation totals; its syscall write fields are explicitly `null` because `/proc/self/io` is unavailable, not zero.

**Interpretation.** Retirement reclaims held originals, but the replica keeps every distinct observed original version in `captures/` indefinitely: 2.4 MB of the structural run's 4.8 MB after retirement, versus a 2 MiB live tree. Whole-owner fallback both rewrites the owner per pull and multiplies retirement metadata writes: the per-entry marker/progress journal rewrites (`ponytail` in `retire_one`) dominate its 11 MB retire cycle. These are fixed tiny-fixture observations on one filesystem, not a capacity model, an affordability claim or a basis for tuning.

## Ceilings

- `(dev, ino)` remains the held-entry identity outside the in-flight marker: a delete-and-recreate that reuses the inode number with different bytes is captured as an edit of the original (bytes preserved, identity misattributed); with identical bytes it is indistinguishable.
- Injected integer clock only. Rollback below recorded evidence stops; a forward clock jump retires early and is not detected. No elapsed seven-day run; real-clock correctness, suspend/reboot and scheduler cadence are unverified.
- A change during the unlink window after the marker (or a late `.git` making `rmdir` fail) stops the entry as `held-review` until reviewed; it is not auto-recaptured.
- No capture, request, receipt or metadata GC. Per-cycle cost rescans held bytes and rehashes all recorded captures.
- One serialized worker; SIGKILL and injected ENOSPC only. No power loss, real disk-full, concurrent collect/retire or adversarial private-state writes beyond the listed cases. ASCII names; native Mac checks are bounded to the fixtures above, not general Unicode or case-insensitive portability.

## Run

```sh
N=/nix/store/v6wsd9nyglmwh32yn7w8z11dq9cksg4m-nodejs-24.20.0/bin/node
$N --check prototypes/sync-safety/incoming-retirement.mjs
python3 -B -c "import ast; ast.parse(open('prototypes/sync-safety/incoming-journal.py').read())"
$N prototypes/sync-safety/incoming-retirement.mjs             # DB-free suite
$N prototypes/sync-safety/incoming-retirement.mjs --workload  # storage workload (~20 MB peak, Linux wchar)
$N prototypes/sync-safety/incoming-retirement.mjs --db        # PARENT-RUN: scratch Postgres per hub-commit.md#run
```

All modes create and remove only `os-sync-PROTOTYPE-incoming-*` temporary fixtures. `--db` owns the `probe` schema like the other database suites; run it serially with them.
