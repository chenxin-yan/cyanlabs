# Filesystem mediation: credible mechanisms, unapproved architecture changes

The owner retained strict live-editor safety and automatic cleanup after the established-engine comparison, and authorized exploring mediation. This permits feasibility research, not adopting a platform, changing system security, installing drivers, or relaxing the Node-only/ordinary-files architecture.

## macOS: prefer investigating File Provider over a private lease API

Apple's [WWDC21 File Provider explanation](https://developer.apple.com/videos/play/wwdc2021/10182/) states at 6:19–6:37 that remote updates use **an APFS compare-and-swap feature to ensure local changes are not lost**, with file coordination/advisory mechanisms in addition. At 7:29–7:41 it states that uploads receive a **clone of changed content**, preserving a consistent upload version despite further changes. These are direct vendor statements of mechanisms relevant to our race, not an inference that a watcher is sufficient.

[Replicated File Provider extensions](https://developer.apple.com/documentation/fileprovider/replicated-file-provider-extension) delegate management/storage of local copies to macOS while the extension supplies remote metadata/content and uploads changes. This is a supported public integration, unlike directly calling XNU's private-entitlement file-lease API. It requires an application extension with native protocol implementations and OS-controlled lifecycle. No TypeScript-only integration has been established.

The system's default dataless/eviction behavior differs from the accepted full-replica contract. However, the documented [`downloadEagerlyAndKeepDownloaded`](https://developer.apple.com/documentation/fileprovider/nsfileprovidercontentpolicy/downloadeagerlyandkeepdownloaded) policy is available from macOS 13.0, including the test MacBook's 14.7.1. Its presence is a reason to test full-local retention, **not certification that all offline/no-eviction requirements are met**. [Working-set/materialization rules](https://developer.apple.com/documentation/fileprovider/synchronizing-the-file-provider-extension) also need to be honored.

Unresolved acceptance gates:
- In-place/atomic saves, retained descriptors/mmap, application restart and provider interruption while remote changes arrive.
- Local-only `.git`, folder moves/deletion with excluded children, case/Unicode rules, root placement and an ordinary-file exit path.
- Full download before claiming offline readiness; keep-downloaded behavior under disk pressure; no hidden conversion to selective hydration.
- Mapping platform item versions, retries and collisions onto the hub's conditional operations and explicit conflicts, without introducing another authority or automatic conflict winner.
- Native extension signing/distribution, lifecycle, stable API connection, minimum supported macOS and a portable backing/export strategy.

Source/doc evidence does not establish the exact descriptor-lifetime behavior or all preservation guarantees on this MacBook. The follow-up [File Provider requirements assessment](file-provider-requirements.md) checks the installed SDK and sample against Atlas and identifies exclusion/collision/root-placement pitfalls. The owner subsequently approved a disposable certificate-free experiment; its [native launch gate](file-provider-launch/README.md) built and registered the test bundle but failed activation, then hit a launch-time signature rejection when using Apple's public testing entitlement. Test domains/registrations were cleaned up. No File Provider race tests or architectural adoption followed.

## Linux: FUSE provides a real lifetime interface

[libfuse 3.18.3 `release`](https://github.com/libfuse/libfuse/blob/fuse-3.18.3/include/fuse_lowlevel.h#L657-L683) is documented to occur after **all file descriptors are closed and all memory mappings are unmapped** for that open. Each open has one release except on forced unmount. This is materially stronger lifetime information than timestamps or a process-list snapshot.

[`forget`](https://github.com/libfuse/libfuse/blob/fuse-3.18.3/include/fuse_lowlevel.h#L253-L289) governs kernel lookup references: an unlinked/replaced inode may still receive operations while references exist. `flush` is not `fsync`, can happen multiple times per open, and cannot substitute for final release. Normal handle retirement is not a daemon-crash/forced-unmount recovery protocol.

A candidate Sync-owned filesystem could mediate path updates, retain a displaced generation while handles remain, and durably capture pending content before retiring it. All writes must traverse that filesystem; directly editing its backing files would bypass the safety mechanism. This is an architectural proposal, not implemented code or a proof. It must handle dirty caches, mmap, concurrent request ordering, remounts, durability, capacity failures and pending-work recovery. FUSE does not by itself provide those semantics.

The trade-off is local access availability: the mediated Atlas path depends on a filesystem process/mount. Independent-readable backing files or an export route must be designed rather than assumed. Node binding/FFI feasibility and packaging are unverified; no native dependency or permission change was adopted.

## Why not simply use macFUSE everywhere?

The [macFUSE backend documentation](https://github.com/macfuse/macfuse/wiki/FUSE-Backends) says its user-space FSKit backend requires macOS **15.4+**, newer than this MacBook. On this Apple Silicon Mac's existing release, its kernel backend requires enabling third-party kernel extensions through Recovery/Reduced Security and installation approval/restart ([installation guide](https://github.com/macfuse/macfuse/wiki/Getting-Started)). That is not authorized by permission to SSH or run synthetic probes, and none was done.

The FSKit backend also documents restrictions including mount points under `/Volumes` and missing FUSE notification support. [macFUSE licensing](https://github.com/macfuse/macfuse/blob/master/LICENSE.txt) includes a commercial binary-bundling restriction. Do not assume it meets the map's open-source/owner-control policy merely because some repository components are visible. Full source availability/modifiability would need separate verification. A read-only installed-path/package check found no standard macFUSE installation on the MacBook; it is not an exhaustive inventory of all filesystem extensions.

## Owner decision required before a further prototype

Permit a narrowly scoped exception for platform-specific replica integration (macOS File Provider plus a Linux mediated-filesystem candidate), while keeping the hosted hub/domain logic in Node/TypeScript and its existing authority/interop constraints; or decline that architectural expansion and leave this ticket blocked.

Approval to investigate mediation is **not** approval of those changes. No ADR, package layout, stack policy, ordinary-file guarantee or platform support claim has been changed by this note. The full hub/Postgres and Notes replay prototype remains outstanding.
