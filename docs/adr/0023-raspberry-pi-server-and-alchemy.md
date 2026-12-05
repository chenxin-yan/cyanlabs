---
status: accepted
---

# The server is a Raspberry Pi at home, with cloud resources declared in Alchemy

Run the hosted OS on the owner's Raspberry Pi 5 at home instead of a DigitalOcean droplet, and declare the few remaining cloud resources with Alchemy instead of OpenTofu. This replaces the host and the cloud-resource tool in [ADR-0018](0018-nixos-server-and-declarative-infrastructure.md) and reverses one constraint in [ADR-0002](0002-hosting-and-access.md). Everything else in both still applies: NixOS, Tailscale-only access, sops-nix, deploy-rs, and a server that never updates itself. Decided in [Build order: first slice and Module sequence](https://github.com/chenxin-yan/os/issues/39), after the [hosting](../research/hosting-options.md) and [Alchemy](../research/alchemy-vs-opentofu.md) re-checks.

## The server

- A Raspberry Pi 5 with a 2 TB NVMe drive, freshly installed with NixOS from the repository flake. It runs what the droplet would have run: `os-api`, later `os-web`, Postgres, Caddy and Tailscale.
- Nothing listens publicly. Tailscale reaches the Pi through home NAT, so no port is forwarded and no public address is needed.
- There is no cloud server at v1, not even a standby. If the Pi is lost, recovery is [ADR-0017](0017-backup-and-recovery.md)'s manual runbook onto any machine that can run the same NixOS configuration.
- The restore drill restores from R2 into a throwaway virtual machine on the owner's Linux computer, not onto a temporary droplet.
- Backups are unchanged: restic to Cloudflare R2 every six hours. With the server at home, R2 is the only copy outside the house.

**The owner accepted that a home power or internet outage takes the OS offline.** ADR-0002 recorded the opposite wish. During an outage the desktop Atlas replicas stay editable and sync when the Pi returns; the web app, CLI, agents, and the OS's Tasks, Mail and Calendar views stop. A power cut is a crash for Postgres and the Sync hub, which are designed to recover from process crashes but were never tested against power loss ([ADR-0004](0004-sync-semantics.md)).

The owner chose this for cost and simplicity: about a dollar or two of electricity a month against US$24, on hardware already owned. Cloudflare Workers were rejected because the Sync hub needs a long-running process with a real disk; a hosted database such as PlanetScale was rejected because it costs more, sits on a public endpoint and puts a network hop in every query. Keeping live data off the Pi so that a second deployment could share it was considered and dropped: Sync assumes exactly one hub.

## Three checks before relying on it

Slice 0 must show, on the owner's actual Pi:

1. NixOS boots and runs from the NVMe drive. Pi 5 support relies on a community project and may need a microSD card for the boot files.
2. The drive honours flushes: Postgres's `pg_test_fsync`, then a pull-the-plug test with Postgres and the Sync hub under write load.
3. The OS package builds for `aarch64-linux`. The probes cover only `x86_64-linux` and `aarch64-darwin`, and the CLI build embeds a Bun binary.

If one fails, return to the owner. ADR-0018's droplet remains the documented alternative; it is not provisioned.

## Cloud resources

What is left to declare is small: the R2 backup bucket with its lock rules and scoped keys, the Cloudflare DNS records, and the Tailscale access policy and tags.

- Use **Alchemy 2** (Effect-native, Apache-2.0, `2.0.0-beta.88` when decided) in one `infra/` workspace. The owner accepts a prerelease here: the scope is tiny, changes are rare, and re-declaring three kinds of resource in another tool would take about an hour.
- Pin one exact version and upgrade only when the infrastructure is touched. Alchemy pins Effect to `~4.2.0`; slice 0 decides whether the workspace shares the catalog or keeps its own lockfile so an Effect upgrade never waits on it.
- Alchemy has no Tailscale provider. Write a small resource of our own for the access policy. If that proves awkward, keep the policy as a file in the repository that the owner pastes into Tailscale once.
- State is a local folder on the owner's Linux computer, covered by that computer's own backups. Alchemy encrypts only the secrets in its state. If the state is lost, the resources are re-adopted.
- Application packages never import the `infra/` workspace, and the Pi itself stays a NixOS configuration deployed with deploy-rs.

OpenTofu with terranix stays the documented fallback. It won the comparison on stability, an official Tailscale provider and whole-state encryption; with no droplet to manage, the owner preferred one language and Effect throughout.

## Not verified

Nothing here is provisioned or run. Pi 5 boot behaviour, the drive's flush behaviour, the `aarch64-linux` build, where that build runs for a deploy, and every Alchemy detail above come from documentation read on 5 December 2026.
