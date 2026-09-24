# File Provider against the Atlas requirements

**Verdict: credible enough for a disposable experiment, not a selected or proven protocol.** Apple's documented mechanisms address the local-install race more directly than the ordinary-directory installers we tested. They do not establish the complete Atlas contract. Native integration, system-controlled replica placement and transient dataless files would require explicit architectural consideration; none is approved.

Scope is actor-neutral: two computers can produce competing edits, regardless of whether a human or an agent makes them. The accepted requirements remain [ADR-0004](../../docs/adr/0004-sync-semantics.md); this note neither relaxes them nor resolves [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26).

## Evidence and compatibility

Initial read-only SSH inspection found macOS **14.7.1**, Xcode **16.2**, macOS SDK **15.2**, and `security find-identity -v -p codesigning` reported **0 valid identities**. This is not proof that every possible local signing route is unavailable. The subsequently owner-approved [certificate-free launch probe](file-provider-launch/README.md) compiled and registered a temporary native bundle, but did not pass activation. Its public testing-entitlement variant was rejected at process launch by macOS signature validation. All test domains/registrations were cleaned up; no account setup or security-policy changes were made. No File Provider race tests ran.

Sources below combine Apple's public documentation with headers from that installed SDK. An SDK availability declaration is evidence that an API is intended to work on macOS 14, not a runtime test of that implementation.

The [sample page][sample] advertises macOS 15+/Xcode 16+, but the [downloaded project][download] declares `MACOSX_DEPLOYMENT_TARGET = 13.0` in its Debug and Release project configurations. Its README asks for a developer team and a team-specific App Group. Therefore the earlier page-only inference that this sample necessarily requires an OS upgrade is unsupported. Build/runtime compatibility remains untested; no deployment-target workaround was applied.

## Requirement assessment

### Competing edits and ordinary editors: promising mechanism, critical test still missing

Apple's [WWDC21 explanation][wwdc] states:

- At 6:19–6:37, remote installation uses an APFS compare-and-swap feature so local changes are not lost, in addition to file coordination/advisory locking.
- At 7:11–7:24, the kernel recognizes safe saves and remaps item identifiers to replacement file IDs.
- At 7:29–7:41, uploads receive a clone so later local writes do not change the uploaded snapshot.
- At 11:58–12:08, reads of already-downloaded files use regular local files without involving the extension. POSIX access is supported, not restricted to applications using File Provider APIs.

`NSFileProviderReplicatedExtension.h:640–660` explicitly says direct filesystem changes must be handled and passes the version last reflected on disk as `baseVersion`. The provider, not Apple, chooses conflict resolution. The header even describes discarding local edits as a possible policy: **that policy is not acceptable for Atlas**. The hub must compare the base and preserve a divergent candidate before the extension acknowledges a result that permits replacing it.

These statements justify testing, but do not specify every late write through an already-open descriptor or shared writable mmap during installation/deletion. Neither those cases nor editor applications have been tested in a File Provider domain. Upload clones are consistent snapshots, not a promise to capture every intermediate save.

### Automatic pulls and cleanup: supported flow, no complete reclamation proof

The [sample documentation][sample] supports app-side polling followed by `signalEnumerator`; Apple push notifications are not mandatory. For a replicated extension, the installed `NSFileProviderManager.h:86–90` says to signal `.workingSet`; other container identifiers are ignored. The broader [synchronization article][sync] also describes signaling individual containers; prefer the more specific replicated-extension header for this integration.

macOS applies changes and manages temporary transfer files. `NSFileProviderReplicatedExtension.h:684–689` says the upload URL belongs to the system and is unlinked after completion; an extension retaining it must clone it into its container first. Atlas must durably preserve pending/conflicting content before releasing that handoff, whether in an accepted hub operation or a recoverable local spool.

`NSFileProviderManager.h:483–487` documents refusal to evict dirty files, non-purgeable files, files with open descriptors (`EBUSY`), or multiple hard links. This is useful evidence of descriptor awareness, **not proof of the lifetime rules for remote replacement or internal retired versions**. Safe automatic cleanup after concurrent writes, crashes and mmap remains an experimental gate. Keep-downloaded current files and cleanup of obsolete transfer/version storage are different requirements.

### Full offline replica: explicit retention policy, readiness must be established

[`downloadEagerlyAndKeepDownloaded`][keep] is available from macOS 13. The installed `NSFileProviderItem.h:280–288` says it downloads content and remote updates eagerly and prevents eviction under disk pressure and other triggers. Descendants can inherit their parent's policy. This is stronger than merely requesting a download once.

For Atlas, the proposed configuration would apply that policy from the root and report the entire included tree through the working set, consistent with [Apple's working-set rules][sync]. But the following are not equivalent to a complete offline replica:

- A materialized directory: its children can still be dataless.
- A successful `requestDownload` callback: the request was acknowledged, not completed; directory requests enumerate only one level (`NSFileProviderManager.h:555–572`).
- An empty pending-items list: that list is delayed, capped, and omits initial local uploads (`NSFileProviderReplicatedExtension.h:952–991`).

`waitForStabilization` is documented as catching up with filesystem/provider changes through the time of the call and is useful for testing (`NSFileProviderManager.h:521–534`). It does not replace verifying a complete, revision-bound inventory and actual offline reads.

**Contract tension:** File Provider still uses dataless objects during materialization. Eager retention does not erase ADR-0004's literal “no selective hydration, placeholders or eviction” rule. A fully downloaded, non-evictable working tree after initial preparation might meet the owner's practical intent, but that interpretation is not yet accepted. Capacity failures must remain errors, not permission to silently drop local content. Disk-pressure behavior has not been exercised; filling the owner's system disk is not an approved test.

### Local-only `.git`: public mechanism, deletion semantics need care

[`excludedFromSync`][exclude] is available from macOS 13. `NSFileProviderReplicatedExtension.h:484–499` distinguishes two responses:

- Returning no created item and no error **deletes the local item**, recursively for a directory. Do not use this to ignore `.git`.
- Returning `excludedFromSync` keeps the item local.

`NSFileProviderError.h:137–159` adds an important detail: exclusion ensures the item/descendants are downloaded, then issues a **deleteItem callback to the provider**. Metadata changes trigger reevaluation; APIs can reevaluate previously excluded or previously synchronized items.

This is not an automatic pass for Atlas. The adapter must not translate that exclusion callback into a hub deletion when an exclusion changes. Nor may it upload `.git` first and exclude it later. How previously synchronized exclusions interact with future enumeration needs testing. Project moves, remote parent deletion, excluded descendants, and both `.git` files and directories at any depth remain unverified. Ordinary dotfiles such as `.obsidian` must stay included.

### Paths and root placement: not a transparent directory watcher

The replicated-domain initializer has no arbitrary directory argument (`NSFileProviderDomain.h:117–139`). Importing an existing directory transfers ownership and moves it away, invalidating its old URL (`NSFileProviderManager.h:377–399`). The external-volume initializer is macOS 15+ and chooses a volume, explicitly not a path within it (`NSFileProviderDomain.h:142–154`, `NSFileProviderDefines.h:43`). No supported way to manage the existing `~/atlas/` directory in place on macOS 14 was established. An alias/symlink entry path would be a separate compatibility decision and is not implemented or approved.

The framework also has automatic collision “bouncing”: it may rename one item instead of overwriting it (`NSFileProviderReplicatedExtension.h:478–482,718–725`; `NSFileProviderManager.h:113–120`). Avoiding byte loss is useful, but automatic filename changes are not Atlas's explicit-conflict policy. The adapter must surface these situations rather than silently accept the platform's default result. Case-only moves, normalization and folder operations remain tests, not guarantees.

### Crashes, state loss and portable exit: useful recovery APIs, not a backup

The [sample documentation][sample] says extension crashes cause modification retries. The installed header gives a stable template item identifier for creation replay after a crash (`NSFileProviderReplicatedExtension.h:434–436`). This does not establish end-to-end hub operation identity or exactly-once mutations; lost responses and provider restarts still need a durable retry protocol.

`reimportItems` can scan cached data after loss of identity state; when identities remain stable, an expired sync anchor requests re-enumeration (`NSFileProviderManager.h:406–435`). Neither grants permission to infer deletion or upload stale content over newer hub revisions. The header's remove-and-readd option is explicitly for cases where retaining cached data is unnecessary, so it is not Atlas's state-loss recovery procedure.

The [domain removal modes][removal] include **preserve downloaded user data** (macOS 12+), returning a preserved location. This is a supported exit building block. It is not a guarantee that placeholders become files, unresolved conflicts outside the domain are exported, or uninstalling an app follows the same procedure. A portable exit must verify ordinary readable bytes for accepted content, pending edits and unresolved candidates, including excluded local `.git`. An offline exit and recovery after extension failure remain untested. The domain's disconnected state permits browsing but stops forwarding modifications (`NSFileProviderDomain.h:173–181`); this alone does not prove all reads/writes work after arbitrary provider failure.

## Experiment plan — approved, blocked at launch

The owner approved one disposable macOS-only File Provider experiment and specifically chose investigating certificate-free testing. The [launch-gate results](file-provider-launch/README.md) are negative; the remaining phases below have not run. No real Atlas, production credentials, OS upgrade, driver installation or relaxed security policy. A small native adapter is experimental code, not approval to change the selected Node/TypeScript architecture. Developer-account signing/setup remains paused pending separate owner approval.

1. **Launch gate:** establish a supported build/signing/registration route on macOS 14.7.1. Record exact prerequisite failures; do not bypass them. No developer identity setup without approval.
2. **First decisive test:** both sides start at A. Publish remote B while a local writer produces C through in-place write, atomic replacement, an old descriptor, and shared writable mmap. Exercise writes before/during/after remote installation, provider termination and restart. Require B and C to remain discoverable with C explicitly pending/conflicted; no automatic winner. After writers release handles and transfer processing finishes, verify automatic cleanup does not erase preserved candidates or leave an ever-growing set of obsolete probe generations. Bounded observations are not a universal proof.
3. **Only if that passes:** verify the full synthetic inventory offline after eager download; create and move projects containing excluded `.git`; change an exclusion on already-synced content without a hub delete; delete a parent remotely without losing local excluded/pending work; remove the domain with preservation and read the resulting files with the provider stopped. Test no-collision-rewrite behavior. Pressure/failure injection needs an isolated bounded storage plan, not exhaustion of the owner's volume.

Passing this experiment would support a further protocol proposal, not complete the hub/Postgres, Linux, Notes-feed, retention or power-loss work. Failing it means return with the specific failed requirement rather than weakening safety.

## Source provenance

Installed SDK headers were read from:

```
/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk/System/Library/Frameworks/FileProvider.framework/Headers/
```

Line citations above refer to those SDK 15.2 files, not an assumed implementation of Apple's closed framework. SHA-256 fingerprints for the most-used headers:

```
NSFileProviderReplicatedExtension.h e90fc9b65d68272420052110252818aa8bf6232b1a05bda0b877d1ff8c59f646
NSFileProviderManager.h             ee4aa15a0c48720c2c83c548142f7f0408dfd0c15699e0f0c062cca34ef8168a
NSFileProviderError.h               6e2b7e6b2e622fc9b749f32c3e90509fdcbb05aeaba4e10a5106f424c3b6db7d
NSFileProviderItem.h                c6bc99f6fa4897615d10558b43a3217fca66de5fb139aeb97480ef0df9bba6c1
```

Sources:

- [Apple: Sync files to the cloud with FileProvider on macOS][wwdc]
- [Apple: Synchronizing the File Provider Extension][sync]
- [Apple: Synchronizing files using file provider extensions][sample] and its [sample archive][download]
- [Apple: downloadEagerlyAndKeepDownloaded][keep]
- [Apple: excludedFromSync][exclude]
- [Apple: domain removal modes][removal]

[wwdc]: https://developer.apple.com/videos/play/wwdc2021/10182/
[sync]: https://developer.apple.com/documentation/fileprovider/synchronizing-the-file-provider-extension
[sample]: https://developer.apple.com/documentation/fileprovider/synchronizing-files-using-file-provider-extensions
[download]: https://developer.apple.com/tutorials/612c24319d8c/SynchronizingFilesUsingFileProviderExtensions.zip
[keep]: https://developer.apple.com/documentation/fileprovider/nsfileprovidercontentpolicy/downloadeagerlyandkeepdownloaded
[exclude]: https://developer.apple.com/documentation/fileprovider/nsfileprovidererror/excludedfromsync
[removal]: https://developer.apple.com/documentation/fileprovider/nsfileprovidermanager/domainremovalmode
