# THROWAWAY — directory publication, empty deletion and Git recovery

Question: which native directory steps can support the accepted metadata rules without overwriting an occupied directory, recursively destroying excluded contents, or reporting an interrupted operation as complete?

This [Python probe](directory-apply.py) follows [directory metadata admission](directory-safety.md) and [one-file lifecycle recovery](lifecycle.md), under [issue #26](https://github.com/chenxin-yan/os/issues/26). **It is a filesystem-only journal experiment, not their complete integration or an owner-approved directory protocol.** No production binding/runtime is selected.

## Smallest useful boundary

- One explicit, reviewed directory identity and a complete tiny-tree manifest; no watcher inference, digest-based rename guessing or hub admission simulation. The local baseline's `revision` is a fixture generation, **not an acknowledged hub revision**.
- Move `Project` to `Moved` or case-only `project` on the same filesystem. Temporarily retain the original directory outside the synthetic Atlas, in a private state directory, then publish it with a native exclusive rename. This creates an intentional visibility gap; the two renames are **not** one atomic folder transaction.
- Delete **only an empty directory**, through retained displacement, persisted removal intent and `rmdir`. Nonempty included trees and known Git repositories stop **before displacement**. There is no recursive-delete worker and no implicit policy of moving excluded `.git` away to finish a remote deletion.
- Persist intent, namespace application, baseline application and completion separately. A fresh process identifies the retained/published directory by its reviewed device/inode, not equal bytes. A completed receipt is a no-op on later saves/recreated sources; missing baseline remains review-only.
- A recovery pin stops progress. Source/root identity changes, symlinks/special files, observed descendant changes, occupied destinations and unsupported Git layouts stop rather than produce success. A late descriptor write into a displaced tree pins that tree for review; it is not rebased or discarded.

The nonempty-delete stop is deliberate: the one-file install/retirement fixture cannot be assumed to authorize arbitrary descendant removal. Integrating frozen per-file candidates, conflicts and retirement before any included-file removal remains the next gate. No seven-day retirement or history GC is implemented here; empty-directory removal does not reclaim mutable file originals.

## Native operations, not check-then-rename

Python's ordinary rename, like Node's, is insufficient for no-clobber publication. The probe calls the existing public libc entry point through **stdlib `ctypes`**, with explicit argument/result types and errno handling:

| Host | Native call | Flag |
| --- | --- | --- |
| Linux | `renameat2(fromfd, from, tofd, to, flags)` | `RENAME_NOREPLACE = 1` |
| macOS | `renameatx_np(fromfd, from, tofd, to, flags)` | `RENAME_EXCL = 4` |

An unsupported symbol/filesystem fails; there is **no ordinary-rename or copy/delete fallback**. A deterministic writer creates an empty destination after the last absence check. The exclusive syscall rejects it instead of replacing its identity. Observed ASCII case-fold aliases also stop, but a case-sensitive filesystem does not thereby gain atomic Unicode/case-insensitive name reservation.

The worker uses directory descriptors and no-follow opens for tree reads, and never recursively deletes. Git config is parsed from bytes already read through those descriptors, with includes disabled, rather than reopening an untrusted live path. Intent/baseline records use flush + atomic replace + directory flush; recovery also flushes both namespace parents. These ordered calls and SIGKILL tests are **not host/power-loss certification**, durable hardware-cache tests or an atomic filesystem snapshot.

Sources used before implementation:

- [Linux rename manual](https://man7.org/linux/man-pages/man2/rename.2.html) and [Linux v6.18 public flag definitions](https://github.com/torvalds/linux/blob/v6.18/include/uapi/linux/fs.h).
- [XNU 10063.141.1 declarations/flags](https://github.com/apple-oss-distributions/xnu/blob/xnu-10063.141.1/bsd/sys/stdio.h) and [rename manual](https://github.com/apple-oss-distributions/xnu/blob/xnu-10063.141.1/bsd/man/man2/rename.2), matching the installed Mac's Darwin 23.6 / XNU 10063.141.1 kernel family. Runtime symbol availability and actual calls were checked on the hosts; no SDK/compiler installation was needed.
- Python **3.13** [OS functions](https://docs.python.org/3.13/library/os.html) and [ctypes](https://docs.python.org/3.13/library/ctypes.html).

## Git: bytes are not the entire relationship

The positive fixture is a **real, disposable embedded repository**, with a commit, a modified tracked file, a staged addition and an untracked file. Normal and case-only moves are interrupted at six boundaries each. After recovery, the full inventory retains file/directory identities and content digests, `git status --porcelain` matches, and `git show HEAD:note.md` still reads the committed bytes. User/global/system Git configuration and inherited `GIT_*` overrides are excluded; fixture commits have an explicit throwaway identity, no template hooks and no signing.

The probe conservatively stops for `.git` files, registered worktrees, submodule metadata, common directories, alternates and config keys outside the embedded fixture's small allowlist. This is **not a complete Git topology detector** or a production configuration policy.

A separate **COUNTEREXAMPLE** creates a working linked checkout, confirms the guard refuses the main-repository move, then deliberately bypasses the guard with a raw directory rename. The main repository's metadata bytes/identities survive, but `git status` in the linked checkout fails. Thus moving `.git` unchanged does not establish Git usability.

This matches [Git 2.55.0's worktree documentation](https://github.com/git/git/blob/v2.55.0/Documentation/git-worktree.adoc): a manually moved main worktree can disconnect linked worktrees; the supported recovery tool is `git worktree repair`. **No automatic repair was implemented or run**, because it can modify relationships outside the moved Atlas subtree. It needs its own scope/ownership/recovery design, rather than a local path-rewriting workaround.

Concurrent Git operations can change these relationships between observation and rename. The manifest checks are not a Git transaction or filesystem lock: **live Git relocation safety remains unproven and this gap is not waived by the accepted uncaptured-document-write limitation.** The restricted positive fixture does not establish arbitrary `.git` move support.

## Run and inspect

From the prototype worktree, using the already-installed Python and Git:

```sh
python3 prototypes/sync-safety/directory-apply.py
```

No database, network, package install, signing, privileged helper or host configuration is needed. Every worker uses a fresh process inside its own `os-sync-PROTOTYPE-dirapply-*` temporary fixture. The worker's file effects are separate from the harness's recursive **fixture cleanup**. Do not point it at actual Atlas, a user's repository or production state.

State, printed outcomes and on-disk checkpoints distinguish `prepared`, `held`, `remove-intent`, `applied` and `complete`. Blocked post-displacement work stays retained under `state/held` and the baseline does not advance. A production engine must expose that location/dependency and integrate capture/review; this probe does not supply a user-facing recovery tool. A path can be temporarily absent while the operation is incomplete.

## Verification and remaining scope

[Linux output](directory-apply-linux.txt) and [macOS output](directory-apply-macos.txt): **35 scenario groups per host**, each harness exit **0**, plus one separately labelled linked-worktree **COUNTEREXAMPLE**. Both hosts used Python **3.13.15** and Git **2.55.0**; Linux was **6.18.36**, Mac **14.7.1 / Darwin 23.6.0**. Native symbol selection is included in each log. The original run at prototype commit `25426f6` used matching source SHA-256: `093b17d41de330c37e56bc2e3406138c4a163a5b5823bd4060b278537bb171c5`.

Assertions were written alongside the harness, not a pre-implementation failing suite. Two temporary Linux negative controls then failed the intended assertions, each exit **1**: removing the exclusive flag replaced an occupied empty directory; substituting recursive removal erased the late `.git`. The validating driver exited **0**. Mutants, all temporary repositories/linked checkouts and the Mac source directory were removed. No dependencies, database containers, host/editor settings or actual Atlas content were changed.

Python syntax compilation passed on both hosts. Markdown local-link/whitespace and Git diff checks passed. No existing runtime module changed; unchanged Node/Postgres/editor suites, independent review and full selected-stack gates were not rerun. The two namespace renames, repeated scans and journal transitions remain a bounded candidate, not a certified directory protocol.

A subsequent [nonempty-delete coordinator](directory-delete.md) reuses this module's native operations and adds an exclusion-stopping inventory mode; its evidence includes reruns of this unchanged default harness on both hosts. That coordinator joins two leaves to per-file retirement but is not a full installer.

Still open: general nonempty deletion and shared outbox/hub integration, multi-operation/concurrent Sync workers, deep destination-ancestor movement and continuously changing roots, atomic source-identity compare-and-rename, arbitrary Git topology/concurrent Git changes, Unicode/portable names, cross-device/network filesystems, real permission/capacity faults and power loss. Directory descriptors prevent the tested symlink traversal; they do not prove an ancestor cannot be moved elsewhere by another actor after validation. No source-copying or broader exception is adopted to bypass these gaps.
