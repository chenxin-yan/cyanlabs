---
status: accepted
---

# One NixOS server on DigitalOcean, with all infrastructure declared in Nix

**Largely superseded by [ADR-0023](0023-raspberry-pi-server-and-alchemy.md):** the server is the owner's Raspberry Pi at home, its machine configuration lives in the owner's dotfiles and imports a module from this repository, deploy-rs is dropped, and cloud resources are declared with Alchemy. NixOS, sops-nix and Tailscale-only access below still apply. The droplet and OpenTofu remain the documented fallback. The private-repository and no-CI assumptions below are historical; see [current checks](../../README.md#checks).

Run the hosted Cy on a single DigitalOcean droplet running NixOS, replacing Railway from [ADR-0002](0002-hosting-and-access.md). Declare the machine with NixOS and every cloud-side resource with OpenTofu written in Nix, replacing Alchemy. Nothing is configured by hand except creating accounts and the first API tokens. Decided in [Hosting: move off Railway — host and deployment tooling](https://github.com/chenxin-yan/cyanlabs/issues/38).

The owner wanted to leave Railway, keep access independent of home power and internet, prefer a popular, battle-tested provider, and make all infrastructure declarative with minimal lock-in.

## Host

- One DigitalOcean Basic droplet in a US region, initially 2 vCPU / 4 GB / 80 GB SSD at about US$24/month. One user's Postgres, Node API/web, Sync hub, Caddy and Tailscale fit in 4 GB.
- Mail keeps only a 30-day cache ([ADR-0019](0019-mail-recent-window-cache.md)), so 80 GB is expected to suffice. If a volume is ever needed and would break the US$25 budget, return the trade-off to the owner rather than silently overspending.
- Postgres and Sync's stored contents live on the droplet's local filesystem, which satisfies the fsync-based Sync protocol in [ADR-0004](0004-sync-semantics.md).

## Declarative configuration

- **The machine:** a NixOS configuration in the repository flake declares Postgres, the Cy services, Caddy, Tailscale, the firewall, systemd timers and restic per [ADR-0017](0017-backup-and-recovery.md). Install it once with `nixos-anywhere`; deploy changes with deploy-rs from the owner's Linux computer. No CI pipeline at v1. The [hosted deployment contract](../../README.md#hosted-deployment) has the details.
- **Cloud resources:** OpenTofu, generated from Nix with terranix and run from the flake, declares:
  - the droplet;
  - the R2 backup bucket, its lock rules and access keys;
  - Cloudflare DNS records;
  - the Tailscale access policy, tags and auth keys.

  Its state is stored encrypted (OpenTofu state encryption) in R2. Alchemy was rejected: it is still beta, has no Tailscale provider, and couples infrastructure and runtime code against [ADR-0008](0008-monorepo-contract.md).

- **Secrets:** sops-nix keeps server secrets encrypted in the repository; only the owner and the server's own key can decrypt them. Recovery copies stay in 1Password per ADR-0017. Secrets never enter the Nix store, logs or build caches.
- **Bootstrap:** creating the Cloudflare, Tailscale and DigitalOcean accounts, buying the domain and minting the first API tokens are the only manual steps, kept as a short checklist.

## Access and updates

- Nothing listens publicly, including SSH. Caddy serves the custom domain only on the Tailscale interface, with certificates renewed by DNS-01 through Cloudflare DNS. ADR-0002's private-access, no-separate-login and origin/CSRF rules are unchanged.
- The Tailscale policy lets only the owner's devices reach the server, on HTTPS and SSH. The server is tagged so it cannot initiate connections to those devices.
- The server never updates itself. The repository is private and its inputs are pinned, so unattended upgrades would need a GitHub token and builds on the server, or a CI job. Instead, the README's weekly dependency review bumps the pins (nixpkgs included) and the owner deploys. deploy-rs rolls back automatically if a deploy breaks its own connection. Nothing listens publicly, so a weekly security cadence is accepted.

## Trade-offs and lock-in

Self-managing one server costs some operations work. In return:

- private ingress becomes standard Tailscale/Caddy configuration, instead of the unverified custom-domain route on Railway;
- costs are flat;
- the server uses the same Nix toolchain as the desktops.

Managed platforms only saved OS patching, which automatic NixOS upgrades cover. Cheaper hosts, such as Netcup ARM at about half the price, were set aside because they are less mainstream and offer no declarative provisioning. Hetzner's US pricing no longer fits the budget.

Lock-in is low:

- The NixOS configuration runs on any VPS or hardware.
- Postgres and restic are open formats.
- R2 is S3-compatible, so `restic copy` moves backups elsewhere.
- DNS is standard.
- Tailscale's coordination service is the main remaining dependency; Headscale is its self-hosted exit.

None of this has been provisioned or verified yet.
