# Upstream-only investigation: Vite alias / strict pnpm peers

2026-09-24. Owner explicitly chose upstream-only investigation, not a local alias
exception. No package/configuration workaround, dependency patch, tool substitution,
public issue or PR was made during this investigation.

## Conclusion

**No verified upstream solution preserving strict peer validation was found for
this published bundle.** Keep issue #32 blocked; do not declare a compatible
catalog or adopt Nub. Vite+'s shipped migration deliberately suppresses these peer
checks, rather than interpreting its embedded Vite version. That conflicts with
the owner's chosen no-local-exception path.

This is a packaging/peer-validation finding, not proof that Vite 8 or Kit fails at
runtime. The probe's original Vite/core alias and exact Vitest alignment are correct;
adding independent Vite or weakening peer validation would change the gate.

## Version-matched evidence

1. **Published Vite+ latest remains 1.0.0-rc.0**; its matching core latest is also
   1.0.0-rc.0. Registry metadata snapshots are `vite-plus-latest.json` and
   `@voidzero-dev__vite-plus-core-latest.json`. The core manifest identifies embedded
   Vite 8.3.0, Rolldown 1.2.9 and tsdown 0.23.0.
   [Published core manifest](https://unpkg.com/@voidzero-dev/vite-plus-core@1.0.0-rc.0/package.json)

2. **Current shipped migration uses blanket peer exceptions.** In unmodified
   `vite-plus@1.0.0-rc.0/dist/editor-DMBczTdj.js`, `rewritePnpmWorkspaceYaml`
   lines 7486–7503 adds every managed tool key to `peerDependencyRules.allowAny`
   and writes `allowedVersions[key] = '*'`. `pnpmPeerDependencyRulesSatisfyVitePlus`
   lines 8392–8396 considers those blanket settings part of completed migration.
   This is stronger/current evidence than the older upstream issue comment.
   `vp migrate` was **not** run against the probe: its changes would violate the
   owner's no-local-peer-exception instruction.
   [Exact shipped source](https://unpkg.com/vite-plus@1.0.0-rc.0/dist/editor-DMBczTdj.js)

3. **The documented upstream issue is closed with a workaround, not a strict fix.**
   Vite+ #1021's maintainer states that the package manager sees Vite+'s version
   through the alias, and recommends `allowAny`; a later maintainer points back
   to that workaround. Full issue/comments are saved as `vite-plus-1021.json`.
   [Maintainer explanation](https://github.com/voidzero-dev/vite-plus/issues/1021#issuecomment-4107741386)

4. **pnpm's installed-version code explains the observed behavior.** In v12.3.4,
   `override_peer_group` adds non-range overrides such as an npm alias to ordinary
   dependencies while retaining the original peer declaration. The peer resolver
   checks the provider package version against the peer range; it does not use
   Vite+'s `bundledVersions.vite` here. The lockfile inspector likewise compares
   resolved package version to peer range (lines 503–540).
   [Overrides](https://github.com/pnpm/pnpm/blob/v12.3.4/pnpm/crates/package-manager/src/overrides.rs#L323-L390),
   [peer resolver](https://github.com/pnpm/pnpm/blob/v12.3.4/pnpm/crates/resolving-deps-resolver/src/resolve_peers/walker.rs#L1375-L1428),
   [lockfile inspection](https://github.com/pnpm/pnpm/blob/v12.3.4/pnpm/crates/deps-inspection-peers/src/lib.rs#L503-L540).

5. **Frozen installation intentionally does not revalidate resolved peers.**
   pnpm v12.3.4's `report_peer_dependency_issues` immediately returns when no
   resolution occurred, and its module documentation explicitly directs callers
   to `pnpm peers check` in that case. Executed
   `nix develop 'path:.' -c pnpm -r peers check`: **exit 1**, same Vite mismatches
   as fresh install, saved in `peers-check.log`. Thus the earlier frozen exit 0
   is expected, not evidence that the peer problem disappeared.
   [Exact implementation](https://github.com/pnpm/pnpm/blob/v12.3.4/pnpm/crates/package-manager/src/peer_dependency_issues.rs#L1-L45)

6. **pnpm 12.6.0 exists, but no relevant strict-alias fix was established.**
   Registry metadata is `pnpm-latest.json`. Read its release notes and corresponding
   override/peer-inspection source without installing/upgrading it. Its non-range
   override path still inserts an ordinary dependency without removing the old
   peer, and the inspected peer path still validates the resolved package version.
   Its release-note fix for *named registries* is a different case from a wrapper
   whose package version differs from bundled Vite. We did not execute 12.6.0 and
   do not claim its runtime/install result.
   [Release](https://github.com/pnpm/pnpm/releases/tag/v12.6.0),
   [override path](https://github.com/pnpm/pnpm/blob/v12.6.0/pnpm/crates/package-manager/src/overrides.rs#L345-L375).

## Recommended upstream next step

Request an officially maintained integration that preserves checks against the
**bundled Vite support range**, with positive Vite-8 consumers and a deliberately
incompatible Vite-7-only consumer as regression cases. Ask Vite+ maintainers to
clarify/support strict pnpm installation and document that current migration
suppresses the checks. Any pnpm-side change needs coordination: accepting an alias
must not silently accept incompatible embedded versions. No particular upstream
patch is proven by this investigation, and broad `allowAny` is not that proof.

After an upstream solution is published, rerun fresh strict resolution **and**
frozen installation plus explicit peer checking, then the remaining identity and
runtime gates. Physical inventory currently contains two Vitest peer-context paths;
that separate finding still needs live-graph/runtime verification rather than
blind deduplication or a claim that equal version strings imply one runtime.

## Investigation execution

An attempted read-only scout failed before producing output: workflow
`2c58e411-ed89-472e-849e-9f51db2a33b5`, child
`6c3a1074-4ef9-46f4-bea9-07d49070e5ab`, status failed; runner process 3773061
exited/disappeared, no resumable session. The owner explicitly authorized continuing
inline. This report is the parent's direct source inspection, not a scout result.
Worktree changes were preserved first in `/tmp/issue32-blocker-probe.tar.gz`.
