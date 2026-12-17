---
status: accepted
---

# The server is the owner's Raspberry Pi at home, configured from their dotfiles, with cloud resources declared in Alchemy

Run hosted Cy on the owner's Raspberry Pi 5 at home instead of a DigitalOcean droplet. The owner's dotfiles own the Pi's NixOS configuration and import a NixOS module that this repository exports. Declare the two remaining cloud resources with Alchemy instead of OpenTofu. This replaces the host, the machine configuration, the deploy tool and the cloud-resource tool in [ADR-0018](0018-nixos-server-and-declarative-infrastructure.md), and reverses one constraint in [ADR-0002](0002-hosting-and-access.md). NixOS, sops-nix and Tailscale-only access still apply. Decided in [Build order: first slice and Module sequence](https://github.com/chenxin-yan/cyanlabs/issues/39) and while specifying the foundation slice, after the [hosting](../research/hosting-options.md) and [Alchemy](../research/alchemy-vs-opentofu.md) re-checks.

## The server

- A Raspberry Pi 5 with 16 GB of memory and a 1 TB NVMe drive. It already runs NixOS from that drive, as the host `pi` in the owner's dotfiles.
- This repository's flake exports a NixOS module that declares `cy-api`, later `cy-web`, Postgres, Caddy, the migration step and the backup timers. The dotfiles add this repository as a flake input and enable the module on `pi`. This repository holds no machine configuration.
- The module takes Cy's own packages from this repository's lockfile and pins the Postgres major version. The kernel, Tailscale, Caddy and the rest of the system follow the dotfiles' nixpkgs.
- Secrets live in the dotfiles' existing sops files. The module takes paths to secret files, never secret values.
- Dokploy leaves the Pi: its Traefik held port 443 and it published a webhook through Tailscale Funnel. Nothing on the Pi is reachable from the internet. SSH is also open on the home network, as the way in when Tailscale is down.
- There is no cloud server at v1, not even a standby. If the Pi is lost, recovery is [ADR-0017](0017-backup-and-recovery.md)'s manual runbook onto any machine the dotfiles can configure.
- The restore drill restores from R2 into a throwaway virtual machine on the owner's Linux computer.
- Backups are unchanged: restic to Cloudflare R2 every six hours. With the server at home, R2 is the only copy outside the house.

**The owner accepted that a home power or internet outage takes Cy offline.** ADR-0002 recorded the opposite wish. During an outage the desktop Atlas replicas stay editable and sync when the Pi returns; the web app, CLI, agents, and Cy's Tasks, Mail and Calendar views stop. A power cut is a crash for Postgres and the Sync hub, which are designed to recover from process crashes but were never tested against power loss ([ADR-0004](0004-sync-semantics.md)).

The owner chose this for cost and simplicity: about a dollar or two of electricity a month against US$24, on hardware already owned. Cloudflare Workers were rejected because the Sync hub needs a long-running process with a real disk; a hosted database such as PlanetScale was rejected because it costs more, sits on a public endpoint and puts a network hop in every query. Keeping live data off the Pi so that a second deployment could share it was considered and dropped: Sync assumes exactly one hub.

## Deploys

- A deploy is a dotfiles change: point the Cy input at a commit, push, and switch the Pi. The Pi builds the system itself.
- The dotfiles' nightly upgrade activates whatever is pushed, using the committed lockfile. Versions therefore move only when the owner moves them, but a pushed change can activate unattended. The migration step still takes its backup first.
- deploy-rs and its automatic rollback are dropped. A bad deploy is recovered by switching to the previous NixOS generation by hand.
- **Update, 12 Dec 2026:** The repository is public. The Pi can fetch the pinned input without a repository credential. [CI](../../README.md#checks) verifies changes but cannot activate a release. Hosted Cy remains private to Tailscale.

## Two checks before relying on it

NixOS already boots from the NVMe drive on this Pi, observed on 5 December 2026. The foundation slice must still show, on the Pi:

1. The drive honours flushes: Postgres's `pg_test_fsync`, then a pull-the-plug test with Postgres under write load. Repeat it with the Sync hub when Sync exists.
2. The Cy package builds for `aarch64-linux`. The probes cover only `x86_64-linux` and `aarch64-darwin`, and the CLI build embeds a Bun binary.

If one fails, return to the owner. ADR-0018's droplet remains the documented alternative; it is not provisioned.

## Cloud resources

Two things are left to declare: the R2 backup bucket with its lock rules and scoped keys, and the Cloudflare DNS record.

- Use **Alchemy 2** (Effect-native, Apache-2.0, `2.0.0-beta.88` when decided) in one `infra/` workspace. The owner accepts a prerelease here: the scope is tiny, changes are rare, and re-declaring it in another tool would take under an hour.
- Pin one exact version and upgrade only when the infrastructure is touched. Alchemy pins Effect to `~4.2.0`; the foundation slice decides whether the workspace shares the catalog or keeps its own lockfile so an Effect upgrade never waits on it.
- The Tailscale access policy is not declared here. It serves the owner's whole fleet and stays theirs.
- State is a local folder on the owner's Linux computer, covered by that computer's own backups. Alchemy encrypts only the secrets in its state. If the state is lost, the resources are re-adopted.
- Application packages never import the `infra/` workspace.

OpenTofu with terranix stays the documented fallback. It won the comparison on stability and whole-state encryption; with no droplet to manage, the owner preferred one language and Effect throughout.

## Not verified

Nothing here is provisioned or run. The drive's flush behaviour, the `aarch64-linux` build, building the Cy flake input on the Pi, and every Alchemy detail above come from documentation and read-only inspection on 5 December 2026.
