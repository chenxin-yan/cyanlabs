# Automatic reclamation: supported-platform gate remains open

## Question and owner constraints

Can the retained-inode installer automatically retire displaced local files without losing later writes by ordinary editors? The owner requires both automatic live-editor-safe pulls and automatic cleanup during normal use. A writer-free maintenance window was declined. This research does not select a protocol or relax ADR-0004.

After two research subprocesses failed before producing results, the owner authorized direct parent-session research. Findings below come from primary sources, not those failed runs.

## Linux: a candidate primitive, not a verified reclamation protocol

Linux file leases are stronger than advisory locks: a write lease can be granted only when no other open file descriptions conflict, and subsequent conflicting opens/truncation trigger a lease break. An unprivileged owner can request a lease on an owned regular file; the filesystem must support it. However, the kernel can forcibly break the lease after its timeout. A reclaiming process cannot treat one successful acquisition as permanent exclusion or rely on an event-loop signal arriving before every destructive step.

Sources:
- [Linux man-pages: F_SETLEASE/F_GETLEASE](https://man7.org/linux/man-pages/man2/F_GETLEASE.2const.html).
- [Linux v6.18 locks.c](https://github.com/torvalds/linux/blob/v6.18/fs/locks.c#L1728-L1875): `check_conflicting_open` and `generic_add_lease`, including checks against inode read/write counts and rechecking an acquisition race. This is the 6.18 base source, not a verified match of all 6.18.36 patches installed on the test host.

Still unproved: safe final capture and retirement under lease breaks, descriptor duplication/transfer, shared mappings, hard links and daemon crash. No lease syscall probe or reclamation implementation was run. Linux feasibility alone would not satisfy the macOS contract.

## macOS: the obvious equivalent is private-entitlement gated

The MacBook reports Darwin 23.6.0, `xnu-10063.141.1.701.1~1`. Apple's published `xnu-10063.141.1` source is the matching base release, not the exact `.701.1` patch build.

The source implements `F_SETLEASE` and `F_GETLEASE` for regular files/directories on local filesystems. Write leases are not supported on directories. Crucially, `vnode_setlease` first calls `allow_setlease`, requiring **`com.apple.private.vfs.file-leases`**, and returns `EPERM` without it. The entitlement override is compiled only for DEVELOPMENT/DEBUG kernels. This is not an ordinary public capability supplied by calling libc from TypeScript, compiling a helper, or adding a Node binding. No entitlement bypass, system modification, or kernel change is proposed.

Sources:
- [XNU fcntl dispatch](https://github.com/apple-oss-distributions/xnu/blob/xnu-10063.141.1/bsd/kern/kern_descrip.c#L5001-L5102).
- [XNU entitlement check and lease implementation](https://github.com/apple-oss-distributions/xnu/blob/xnu-10063.141.1/bsd/vfs/vfs_subr.c#L12470-L12733).
- [XNU public header constants](https://github.com/apple-oss-distributions/xnu/blob/xnu-10063.141.1/bsd/sys/fcntl.h#L416-L419).

This is source-confirmed gating, not a runtime `EPERM` reproduction on the MacBook. It rules out assuming this primitive is freely available; it does **not** prove that all possible macOS designs are impossible.

## Why the usual substitutes do not establish this guarantee

- [Apple's flock manual](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/flock.2.html) explicitly states that advisory locks do not prevent access by non-cooperating processes.
- [Apple's file coordination guide](https://developer.apple.com/library/archive/documentation/FileManagement/Conceptual/FileSystemProgrammingGuide/FileCoordinators/FileCoordinators.html) requires presenters to register and coordinate their accesses. NSDocument participates, but this is not a universal barrier against arbitrary command-line/in-place writers.
- A quiet timeout is refuted by the adjacent late-descriptor-write probe. A copied file is not the still-writable original inode.
- A process/descriptor listing alone is not an atomic exclusion mechanism. No race-free enumeration-and-retirement protocol has been established here; do not substitute a successful `lsof` invocation for one.

## Node boundary

The [Node v26 filesystem API](https://nodejs.org/docs/latest-v26.x/api/fs.html) does not expose a direct `fcntl` method. However, [Node v26.10.0 FFI documentation](https://nodejs.org/docs/latest-v26.x/api/ffi.html) documents experimental `node:ffi`, introduced in v26.1.0. It would therefore be inaccurate to claim native calls necessarily require a separately compiled helper on this installed runtime. FFI does not confer Apple's entitlement. No FFI call, dependency, new runtime exception or production integration was adopted. These probes also do not certify the separately selected Node LTS stack.

## Verdict and next decision

**No complete automatic-reclamation protocol has been established within the current ordinary-files replica design.** Retaining displaced inodes is useful bounded preservation evidence but cannot yet be selected: indefinite accumulation does not satisfy the owner's cleanup requirement.

Recommend a bounded feasibility investigation of a supported platform-mediated filesystem boundary or established component before expanding this installer into the full hub prototype. That would reopen architecture/packaging constraints only with owner approval, not silently replace ordinary files, require cooperative editors, or promise File Provider/FUSE solves these races. Alternatively leave this decision explicitly blocked. A public Apple lease capability would remove the identified entitlement obstacle, but it would still require a complete protocol and tests.
