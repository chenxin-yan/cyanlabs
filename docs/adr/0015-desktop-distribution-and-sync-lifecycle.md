---
status: accepted
---

# Nix-only desktops with native user-supervised Sync

Require Nix and Home Manager for `x86_64-linux` with systemd and `aarch64-darwin`. All of the owner's computers use Nix, so a second installer/configuration path adds maintenance without serving a current need. Home Manager declares shared non-secret settings, per-host overrides and persistent enablement; secret values and mutable Atlas/replica state remain outside its store-backed configuration. The [README desktop contract](../../README.md#desktop-distribution-and-configuration) is the single detailed specification.

Use the ordinary CLI's foreground replica under the native user supervisor, not a custom daemon manager. Accept native session behavior, including existing Linux lingering, rather than imposing strict stop-on-logout semantics. Runtime `up/down` changes current state only; later activation/startup may restore declarative enablement. On macOS, stopping must unload the agent rather than invite KeepAlive to restart it. Neither persistent disablement nor temporary stop removes Atlas or pending/conflicted work.

Manually coordinate matching API/CLI/skill releases. Prefer safe incompatible-state refusal over a guaranteed previous-release data downgrade: retaining an old Nix generation does not rewind replica state or provide a backup. A release mismatch pauses remote synchronization without taking away ordinary offline file editing. Single-writer ownership, shutdown and update safety remain subject to the Sync recovery contract, not assumptions about service-manager process counts.

[Desktop distribution and Sync lifecycle](https://github.com/chenxin-yan/cyanlabs/issues/29) records the owner-confirmed decision. This narrows its originally requested non-Nix equivalents and clarifies the desktop ownership in [ADR-0008](0008-monorepo-contract.md); it does not reopen the Node selection or settle the deferred per-Module configuration language. No production implementation, machine reconfiguration or packaging/lifecycle verification occurred. [Task: verify Nix desktop packaging and supervised Sync lifecycle](https://github.com/chenxin-yan/cyanlabs/issues/35) owns the bounded evidence, after the Node-stack and Sync-safety prerequisites.

## Evidence boundaries

- Home Manager's [systemd integration](https://github.com/nix-community/home-manager/blob/f2981148865f7390d187a91d4b1a3a7616047d6d/modules/systemd.nix) and [launchd integration](https://github.com/nix-community/home-manager/blob/f2981148865f7390d187a91d4b1a3a7616047d6d/modules/launchd/default.nix) were inspected at this upstream revision, not a selected project pin. They establish distinct activation mechanisms, not identical restart behavior for every unchanged stopped service.
- [systemd loginctl](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html) documents that lingering starts the user manager at boot and retains it after logout. Home Manager must not change that host policy implicitly.
- The [Nix flake output reference](https://nix.dev/manual/nix/2.34/command-ref/new-cli/nix3-flake.html#flake-format) and [flake-check reference](https://nix.dev/manual/nix/2.34/command-ref/new-cli/nix3-flake-check.html#evaluation-checks) distinguish output evaluation from actual build checks. Neither proves service behavior.
- [Nixpkgs pnpm packaging](https://nixos.org/manual/nixpkgs/stable/#javascript-pnpm) provides the dependency-fetch/build approach; exact helper options, native assets and offline behavior must be checked against the eventual locked source and application bundle.
