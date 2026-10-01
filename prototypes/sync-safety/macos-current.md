# Current native Mac verification

**Bounded prototype evidence, not a selected Sync protocol.** Follow-up for [Prototype: Sync commit recovery and ordinary-editor safety](https://github.com/chenxin-yan/os/issues/26). The owner resumed Mac testing and separately approved a disposable case-sensitive disk image.

## Source and environment

Baseline: `8ad0ddd831d928006c157f93ff74e0ccac0aa810`, plus the test-only fsync instrumentation changes described below. All 28 runtime-source hashes were compared between the Linux checkout and the Mac copies; each completed suite rechecks those hashes. Installer, admission, journal, feed and projection implementations are unchanged.

- Native files/Node/Python: Darwin23.6.0 arm64, Node24.20.0, Python3.13.15.
- Full fixtures: an owned 1GiB sparse, **case-sensitive APFS** disk image, with a private `TMPDIR`. This permits adversarial fixtures containing distinct coexisting case aliases. It is not a disk repartitioning or a change to the user's default filesystem.
- Supplementary probes: the Mac's ordinary **case-insensitive APFS** temporary directory, outside the image.
- Database suites: cached PostgreSQL18.4 in the existing Linux Podman VM, not native Darwin Postgres. Mac client5.8.7/server5.6.0 remain unchanged. Each suite gets a fresh labelled, network-disabled, tmpfs-backed disposable database; no simultaneous database suites.
- No actual Atlas, user editors, dependency changes, VM restart, host limit/configuration changes or retry shim.

## Portable flush instrumentation

The creation, deletion and move harnesses formerly resolved flushed descriptors through Linux `/proc/self/fd`. They now compare `os.fstat` device/inode identities with the expected directories. The move harness serializes decimal strings and uses Node bigint stats; it checks the specific source, destination, held and staged directories. Creation/deletion continue to require their live parent and private staging/held directory respectively.

The real `fsync` still runs. Native rename selection and all installer behavior remain unchanged. Fresh source review found no issues. Linux reruns passed **163 move + 82 creation + 91 deletion = 336 groups**. Three scratch-copy negative controls suppressed identity observation while leaving the actual flush call intact: each exited1 at the intended assertion; the move harness identified both flush-recovery groups. The wrapper's exit0 means expected failures were detected, not normal-suite success.

This observes flush calls and recovery ordering, **not power-loss durability**.

## Native results

The filesystem phase passed **402 groups**, all five commands exit0:

| Suite | Groups |
| --- | ---: |
| Known-ID file moves | 163 |
| Tombstone validation | 28 |
| File deletion | 91 |
| File creation | 82 |
| Stationary files | 38 |

Four supplementary default-filesystem probes also passed: cross-owner move with stable parent/sibling inodes, delivery beside dirty siblings, delivery beside a conflicted sibling, and a case-only move. They are separate copies of the earlier parent probes, configured for the copied source and checking absence by **exact listed spelling**, not case-insensitive lookup. The original parent probes were not modified. These four cases are not a rerun of the entire alias-heavy suite on case-insensitive APFS.

The database phase passed **208 groups**, all eight commands exit0, each with a fresh disposable database:

| Suite | Groups |
| --- | ---: |
| Incoming journal | 44 |
| Scan/incoming coordination | 30 |
| Multi-entry feed | 12 |
| One-file Notes feed | 12 |
| Hub commit/recovery | 23 |
| Directory safety | 18 |
| Subtree lifecycle | 29 |
| Scan fallback | 40 |

Total: **610 groups across thirteen suites**, plus the four supplementary default-filesystem probes. Counts include explicitly labelled negative demonstrations/counterexamples, not solely preservation successes. `fsync=on` and `synchronous_commit=on` were confirmed. Filesystem phase: 272s; serial database phase: 1492s. No suite failed or was automatically retried.

[Native results and source hashes](macos-current-results.txt) retain the complete suite output and supplementary probes. [Linux portability checks and negative controls](macos-fsync-linux.txt) retain the three reruns and intended assertion failures. Historical evidence files remain unchanged.

All suites verified their scratch schemas/owned temporary trees were absent afterward; every owned database was stopped. Final image/source cleanup is recorded with the native evidence. Node syntax, Python AST, local Markdown links/anchors, whitespace/NUL, credential-pattern and Git diff checks are part of the parent gate. Older editor/lifecycle/retirement/move-observation suites were not rerun; this is the current targeted gate, not every historical experiment.

## Interpretation and limits

- Case-sensitive-image success is native Darwin filesystem evidence, not certification of every default case-insensitive behavior. Only the four supplementary cases exercise that default filesystem here.
- Historical logs are retained unchanged. Hardcoded suite-footer wording such as “no Mac … proof” predates this run; the recorded Darwin environment, matching source hashes and actual command exits establish the current bounded evidence. No footer or group count establishes general correctness.
- Existing counterexamples and accepted uncaptured-write limits remain counterexamples/limits, not preservation passes. Current-journal retirement/capacity, full enrollment/reset, general Unicode portability, concurrent-worker safety and production protocol selection remain open.
- The [Podman delayed-cleanup diagnosis](podman-exec.md) is not fixed by this run. Fresh per-suite databases isolate the test scopes; they are not a generic retry or unlimited-throughput guarantee.
- A successful native gate does not select the protocol or close the issue. The [decision brief](decision-brief.md) still requires owner review of the complete evidence and remaining gaps.
