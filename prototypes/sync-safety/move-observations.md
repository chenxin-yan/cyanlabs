# THROWAWAY — ordinary external-move observations

Question: what evidence survives ordinary file-manager/shell moves while the scanner is stopped, and must automatic reconciliation depend on proving a rename? This informs [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26), not a completed identity resolver or selected protocol.

## Owner requirement

Ordinary external changes are the normal usage path. Requiring OS-issued moves or routine manual pairing is not an acceptable replacement for automatic Sync. Main's ADR-0004 records that clarification and the separately accepted reviewed enrollment of nonempty folders. After reviewing this evidence, the owner [accepted the guarded fallback without joined move history](https://github.com/chenxin-yan/os/issues/26#issuecomment-5854479331). Main's ADR-0004 is the canonical policy; admission/recovery remains unverified.

## Runtime observations

Run from this worktree with Node 24 LTS and ordinary `mv` available:

```sh
node --check prototypes/sync-safety/move-observations.mjs
node prototypes/sync-safety/move-observations.mjs
```

The [probe](move-observations.mjs) creates only its own synthetic temporary tree. Every before/after inventory runs in a separate process that exits before the fixture changes. No watcher stream or retained descriptor bridges scans. Actual `mv` performs the ordinary moves; direct filesystem calls simulate in-place writes and replacement saves. These are not GUI/editor application trials.

| Operation between scans | Observed on Linux and macOS |
| --- | --- |
| Same-filesystem file move | Device/inode pair survives; old path disappears. |
| Move followed by in-place edit | Device/inode survives while bytes change. |
| Move one of two equal-content files | Physical observations distinguish them; equal bytes alone do not. |
| Case-only move | Identity survives and directory enumeration reports new spelling. |
| Folder move followed by child replacement save | Parent identity survives; child's inode changes. |
| Replacement save followed by move | Neither the old inode nor old bytes identifies the new path. |
| Copy followed by unlink | Equal bytes at the new path, different physical identity. |
| Create a hard-link alias | Two current paths have the same physical identity; one-to-one matching is invalid. |

This establishes useful observations, **not that device/inode is a permanent logical ID**. No inode-reuse, reboot/remount, cross-device move, event-overflow, concurrent scan, unmount or stale binding protocol was tested. Birth time is recorded but not used as proof: Node documents missing birth-time fallback and mutable Darwin birth-time behavior. No automatic enrollment, rename classification, submission, history association or deletion inference is implemented.

A correct content-only ambiguity example: delete A and independently create C with A's bytes versus move A to C. Both leave the same path/content observations. With two missing equal-content files and two new equal-content files, content cannot determine the pairing. A still-present B is **not** a disappeared-source candidate in Syncthing; this corrects an overbroad example in the delegated source report.

## Reference mechanisms, not adopted dependencies

Read-only local checkouts were clean:

- Syncthing v2.1.3, `946e2b83a1f6c6ae119427c09e0a5802940b82ff`: [scanner](https://github.com/syncthing/syncthing/blob/946e2b83a1f6c6ae119427c09e0a5802940b82ff/lib/model/folder.go#L745-L760) and [findRename](https://github.com/syncthing/syncthing/blob/946e2b83a1f6c6ae119427c09e0a5802940b82ff/lib/model/folder.go#L928-L988) match nonempty new files to missing indexed files using block hashes/size, then mark the old path deleted after sequence validation. This optimization is not a durable causal identity proof. It does not imply ordinary unrecognized moves cannot sync.
- Unison v2.54.0, `b1a49141e7eb5334e31efcf4d08073c192d6c1ae`: [manual](https://github.com/bcpierce00/unison/blob/b1a49141e7eb5334e31efcf4d08073c192d6c1ae/src/strings.ml#L2792-L2818) explicitly describes ordinary moves propagating as creation/deletion when experimental move detection is off. [Heuristic](https://github.com/bcpierce00/unison/blob/b1a49141e7eb5334e31efcf4d08073c192d6c1ae/src/moves.ml#L256-L290) requires matching contents and ranks inode/mtime/path similarity; its own comments exclude move-plus-content-change. These systems provide useful reconciliation patterns, not the OS's hub/revision safety contract.
- [Node 24.20.0 filesystem documentation](https://nodejs.org/download/release/v24.20.0/docs/api/fs.html#caveats): `fs.watch` is not a portable old-path/new-path operation log. File watches can stay attached to replaced inodes; callback filenames are not guaranteed. [Stat documentation](https://nodejs.org/download/release/v24.20.0/docs/api/fs.html#stat-time-values) describes birth-time limitations.
- [Linux inotify](https://man7.org/linux/man-pages/man7/inotify.7.html): native move cookies associate events, but events can be separated, a destination event may be absent, and queues can overflow. Cookies do not supply history while a watcher was stopped.
- [Apple FSEvents guide](https://developer.apple.com/library/archive/documentation/Darwin/Conceptual/FSEvents_ProgGuide/UsingtheFSEventsFramework/UsingtheFSEventsFramework.html): persistent events can narrow rescans after downtime; coalescing/dropped events require rescans. This is not a demonstrated portable causal-identity solution.

A scout traced the reference engines; the parent checked the cited matching logic/manual and corrected the ambiguity example above. No independent protocol review or reference-engine runtime trial was performed. A web search failed at configured Firecrawl credential resolution; direct primary-source fetches succeeded, so no search-result claims are used.

## Owner-accepted direction; protocol still unverified

Separate **automatic convergence of the observed tree** from **continuity of a logical entry's history**:

- Use proven identity evidence to retain move identity and combine compatible move/edit operations.
- Where identity cannot be established, automatically reproducing a healthy, baseline-backed scan as conditional creations/removals is permitted, without claiming those operations are a rename. Old history remains associated with the old entry; the new path has a new entry history.
- This fallback may proceed only after candidate content is durably preserved and original preconditions still hold. Competing hub edits, occupied destinations, unhealthy scans, missing baseline, exclusions and bulk-deletion protection must stop unsafe application rather than silently discarding work. Reviewed first enrollment is unchanged.

The owner selected this over requiring history continuity before automatic reconciliation can proceed. It changes the earlier rule that ambiguous move identity always requires review; it is a separate decision, not an expansion of the practical uncaptured-writer exception. A bounded admission/recovery check must still show no half-applied accepted scan, stale deletion or lost candidate. This acceptance does **not** establish a general batching schema, performance target, identity-binding mechanism or Notes link repair behavior.

## Verification and limits

[Linux output](move-observations-linux.txt) and [Mac output](move-observations-macos.txt): **8 observation groups per host**, exit **0**, Node **24.20.0**, Linux **6.18.36** and Darwin **23.6.0**. Syntax checks exited **0** on both hosts. Source SHA-256 matched: `43ad00bbdde7664b26a45735cef4b332e1b75d22364ce3ab74a086b4cd61e2ba`.

Assertions were written alongside the fixture, not first observed failing before implementation. No safety protocol is claimed by these passing observation checks. Both inventories are quiescent and tiny; birth-time/inode persistence or reuse is not certified. Scanner process restart is not a machine reboot. No hub/database/container, watcher API, real Atlas, active editor, package installation or host configuration was used or changed. Synthetic files and the copied Mac script directory were removed.

Existing hub/directory/editor/lifecycle suites and full selected-stack gates were not rerun: their code is unchanged, and this standalone Node filesystem experiment imports none of it. The overall ticket remains open.
