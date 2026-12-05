---
status: accepted; Railway host superseded by ADR-0018
---

# Railway hosting with private access and a portable exit

**The Railway host choice is superseded by [ADR-0018](0018-nixos-server-and-declarative-infrastructure.md), which runs the OS on a NixOS server.** The access, portability, budget and recovery constraints below still apply; read "Railway" in them as the production host. One exception: [ADR-0023](0023-raspberry-pi-server-and-alchemy.md) hosts the OS on a Raspberry Pi at home, so the owner no longer requires access independent of home power and internet.

Run the OS on Railway to avoid managing a server, rather than a home Raspberry Pi or a self-managed VPS. The owner accepts provider access to readable hosted data, has no regional restriction, and wants access independent of home power and internet. Railway is the selected host, not a required part of the OS's domain model.

## Access

- Use a custom domain over HTTPS, reachable only through Tailscale. The phone, computers, and machines running agents must be enrolled and connected; access from arbitrary browsers on unenrolled devices is not required.
- No separate OS login screen at v1. Tailscale authenticates devices; network policy must restrict access to the owner's authorised devices. Device enrolment and occasional reauthentication remain necessary. 1Password passkeys are not needed for this access model.
- No public route may bypass the private ingress, including a provider-generated hostname or TCP endpoint. Keep browser origin/CSRF protections; network membership does not make requests from arbitrary websites trustworthy. Any proxy identity must come from a trusted ingress, never caller-supplied headers.
- Railway documents a Tailscale Forwarder into its private network. Its built-in HTTPS uses a Tailscale machine name, not the owner's domain. Custom-domain DNS, certificate issuance/renewal, and TLS termination must be specified and verified before deployment; DNS-01 permits certificates without making the OS public.
- Future integrations that need public callbacks must resolve that requirement explicitly; they must not silently expose the private OS API.

## Portability

- Keep Modules and Stores independent of Railway APIs, identifiers, and private DNS names. Provider-specific deployment configuration belongs outside domain packages.
- Use a reproducible runtime deployable outside Railway, with explicit configuration and persistent-data paths. Do not build a multi-provider abstraction or a second production deployment in advance.
- Atlas remains ordinary files. The structured Store decision must support provider-independent export, restore, and migrations. Credentials/configuration and all authoritative state must have an exit path, not just application source code.
- A portability check must restore the OS onto a non-Railway host from documented artifacts, reconnect private access, and verify representative reads and writes. This is a future deployment check, not something demonstrated by this ADR.

## Capacity and recovery constraints

- The target budget is US$25/month excluding the domain. Atlas size, Mail mirror size including attachments, revision retention, compute, and independent backup costs are not yet known; the selected host is not a claim that the budget fits. Size these before selecting the Railway plan or relying on the OS for live data.
- The owner wants self-built Atlas sync and backup. Sync replicas and revision history do not replace independent, versioned recovery copies. Structured Stores also need recovery coverage.
- Accepted recovery targets are at most 24 hours of lost changes and restoration within 24 hours. [ADR-0017](0017-backup-and-recovery.md) selects the backup design; these targets are not verified guarantees.

## Trade-offs

Railway reduces infrastructure work but introduces deployment and billing constraints; portability requires an exercised exit path, not merely avoiding an SDK. Tailscale avoids a separate login flow and public application exposure, but requires enrolled devices and depends on its network/control infrastructure. A custom domain needs more certificate/DNS setup than the built-in Tailscale hostname. Home hosting and a Pi/VPS relay add operations without serving the selected requirements.

## References

- [Hosting topology: Raspberry Pi vs VPS, domain and access model](https://github.com/chenxin-yan/os/issues/3)
- [Railway Tailscale Forwarder](https://docs.railway.com/guides/set-up-a-tailscale-forwarder)
- [Railway pricing](https://docs.railway.com/pricing/plans) and [persistent volumes](https://docs.railway.com/volumes)
- [Tailscale HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates)
- [Let's Encrypt DNS-01 validation](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge)
