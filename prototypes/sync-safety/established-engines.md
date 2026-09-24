# Established engines do not supply the missing guarantee

## Scope and versions

Owner-requested source comparison of ordinary-editor races and automatic cleanup only. This is not a recommendation to replace Sync or a comprehensive assessment of either product.

- **Syncthing v2.1.3**, installed binary version; source commit `946e2b83a1f6c6ae119427c09e0a5802940b82ff`. Also compared the relevant files against current release **v2.1.5**: only `interface{}` → `any` changes in the inspected installer file, no changes to the other inspected primitive/versioner files.
- **Unison v2.54.0**, current published release, not installed; source commit `b1a49141e7eb5334e31efcf4d08073c192d6c1ae`.

Sources were cloned read-only under the main checkout's git-excluded `.agent-sources/`. No daemon was started, settings changed, engine installed, or real file synchronized. The findings are source traces, not end-to-end race reproductions inside these products. The adjacent Node probes establish the underlying filesystem interleavings separately.

## Syncthing

### Last check is not an exclusion barrier

[`performFinish`](https://github.com/syncthing/syncthing/blob/v2.1.3/lib/model/folder_sendrecv.go#L1665-L1717) checks an existing destination using `scanIfItemChanged`, then moves a known conflict aside or removes/archives the old item, then publishes the incoming temporary file through `RenameOrCopy`.

[`scanIfItemChanged`](https://github.com/syncthing/syncthing/blob/v2.1.3/lib/model/folder_sendrecv.go#L2105-L2140) compares observed metadata to the indexed item and requests a rescan if different. The comparison explicitly ignores blocks. It does not prevent another process from saving after the check.

[`deleteItemOnDisk`](https://github.com/syncthing/syncthing/blob/v2.1.3/lib/model/folder_sendrecv.go#L1950-L1976) archives a regular file if a versioner is configured, otherwise removes it. [`RenameOrCopy`](https://github.com/syncthing/syncthing/blob/v2.1.3/lib/osutil/osutil.go#L20-L71) has an internal Go mutex, not an external-editor lock. The ordinary same-filesystem path reaches [`os.Rename`](https://github.com/syncthing/syncthing/blob/v2.1.3/lib/fs/basicfs.go#L200-L210).

**Derived counterexample:** a local save after the check but before removal can be removed without being recorded; even with versioning, an editor can recreate the destination after archival and before the final replacing rename. The inspected call path has no no-clobber publication barrier for that race.

### Versioning is not proof that old descriptors are gone

[`archiveFile`](https://github.com/syncthing/syncthing/blob/v2.1.3/lib/versioner/util.go#L141-L195) moves via `RenameOrCopy`, which can preserve the original inode when rename succeeds. That helps with late descriptor writes while it remains retained. Cross-filesystem fallback copies and removes instead.

The [simple versioner](https://github.com/syncthing/syncthing/blob/v2.1.3/lib/versioner/simple.go#L53-L111) selects cleanup by count and optional age; [`cleanVersions`](https://github.com/syncthing/syncthing/blob/v2.1.3/lib/versioner/util.go#L440-L448) removes selected paths. No open-writer barrier is present in this cleanup path. [Conflict copies](https://github.com/syncthing/syncthing/blob/v2.1.3/lib/model/folder_sendrecv.go#L1880-L1923) can also be removed under configured count limits; they are not equivalent to the OS's never-age-out unresolved candidates.

**Conclusion:** useful change detection, versioning and conflict handling; not the requested loss-free live-editor installation plus provably safe reclamation protocol. Do not generalize this trace to every versioner or quantify its real-world failure frequency.

## Unison

[`renameLocal`](https://github.com/bcpierce00/unison/blob/v2.54.0/src/files.ml#L355-L388) calls `Update.checkNoUpdates`, then `performRename`. Its source explicitly says: **“there is an unavoidable race condition here”**. Nearby commentary discusses the check-to-rename window; that comment is not itself a proof that every possible protocol is impossible.

[`checkNoUpdates`](https://github.com/bcpierce00/unison/blob/v2.54.0/src/update.ml#L2968-L2986) rescans against the expected archive state. [`performRename`](https://github.com/bcpierce00/unison/blob/v2.54.0/src/files.ml#L276-L353) takes the ordinary Unix regular-file path through a backup-by-copy followed by rename over the destination. Its move-first path uses a recovery log, then deletes the displaced temporary item. Neither establishes that external editor descriptors have closed.

[`Stasher.backup`](https://github.com/bcpierce00/unison/blob/v2.54.0/src/stasher.ml#L397-L439) copies when called with `ByCopying`; [backup rotation](https://github.com/bcpierce00/unison/blob/v2.54.0/src/stasher.ml#L325-L338) deletes older versions by count. A copied backup cannot capture writes that occur after the copy.

The [manual source](https://github.com/bcpierce00/unison/blob/v2.54.0/doc/unison-manual.tex#L1088-L1093) says it is safe to modify files while Unison runs, but immediately contains an unpublished `finishlater` note acknowledging races. The concrete implementation qualifies how broadly to interpret that prose.

**Conclusion:** detects changes it observes and retries/fails affected operations, with optional backups and crash-recovery machinery. It does not supply the stronger exclusion/reclamation mechanism missing from this prototype.

## Decision implication

Neither inspected engine closes this architecture gate. Adopting either is not a way to preserve the current strict guarantee without further evidence; their observed approaches accept check-to-replacement race windows. This is a protocol limitation relevant to our stated requirements, not a claim that either product is generally unsafe or violates its published support contract.

No local patches, dependency adoption or upstream bug reports were made. If testing an actual product is pursued later, first reproduce against its supported configuration and clarify its guarantee before calling the behavior an upstream bug.

Remaining choices belong to the owner: investigate a supported filesystem-mediated boundary while retaining the strict requirement, consciously adopt a weaker practical guarantee, or leave the decision blocked. No choice has been made by this research.
