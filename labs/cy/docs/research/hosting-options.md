# Hosting re-check: droplet vs Raspberry Pi vs Cloudflare, PlanetScale, and the bucket

Written 5 Dec 2026. Every price below was read from the vendor's own page on that date unless marked otherwise. "Inference" means my reasoning, not a source.

## The answer in three sentences

Keep ADR-0018 as written: one NixOS droplet, Postgres on its Unix socket, restic to R2. It is the only option that meets every standing rule (Tailscale-only, a real local disk for the Sync hub, Postgres as ADR-0003 says, no redesign) for about US$24. The Pi is a legitimate cheaper host if the owner will accept home power and internet as the availability limit (which reverses ADR-0002); Cloudflare and PlanetScale each break a standing rule or the budget, and the bucket is optional but cheap and useful.

## Comparison

|                                    | A. Droplet (current)     | B. Pi at home                                     | C. Cloudflare                                                              | D. PlanetScale DB (with A or B for compute)          |
| ---------------------------------- | ------------------------ | ------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------- |
| Tailscale-only, nothing public     | Yes                      | Yes                                               | No, unless every device runs Cloudflare's client, which replaces Tailscale | DB endpoint is public TLS unless AWS/GCP PrivateLink |
| Sync hub on a real fsync disk      | Yes                      | Yes if NVMe/SSD that honours flushes; risky on SD | No (Workers: in-memory fs; Containers: disk wiped on sleep)                | Not affected; hub still needs local disk             |
| Postgres as ADR-0003               | Yes, socket, no password | Yes                                               | D1 and DO are SQLite; Postgres only via Hyperdrive to an outside database  | Yes, but over the network with a password            |
| Monthly cost                       | ~$24                     | ~$1–2 power (inference) + hardware                | ≥ ~$32 for one always-on 4 GiB container (my arithmetic), plus a database  | +$5 to +$28 on top of compute                        |
| Independent of home power/internet | Yes                      | No                                                | Yes                                                                        | Yes                                                  |
| Redesign needed                    | None                     | aarch64-linux build and boot path                 | Sync hub, background jobs, ingress, database                               | Credentials, latency, backups                        |
| Lock-in                            | Low                      | Lowest                                            | High                                                                       | Low (plain Postgres dumps)                           |

## Evidence

### A. Current plan

1. The 2 vCPU / 4 GiB / 80 GiB Basic droplet is **$24.00/month** ($0.03571/hour, 4,000 GiB transfer). The smallest droplet is $4 (512 MiB). Source: [DigitalOcean droplet pricing](https://www.digitalocean.com/pricing/droplets), read 5 Dec 2026. Direct. High confidence.
2. R2 is $0.015/GB-month with 10 GB-month free and free egress, and it supports prefix-based bucket locks, including indefinite ones. Sources: [R2 pricing](https://developers.cloudflare.com/r2/pricing/), [bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/) (page dated 2026-10-28). Direct. High.
3. Tailscale's free Personal plan covers up to 6 users, unlimited user devices and 50 tagged resources. Source: [Tailscale pricing](https://tailscale.com/pricing). Direct. High.
4. Total is about $24, leaving about $1 of the $25 budget. Inference.

### B. Raspberry Pi

5. **NixOS support.** Pi 4 boots the generic aarch64 SD image. Pi 5 needs a `nixos-unstable` image because the 26.05 images lack the Pi 5 boot files. Released U-Boot 2026.07 cannot boot a Pi 5 from NVMe, so the usual layout is microSD for boot and NVMe for the root. The community flake [nvmd/nixos-raspberrypi](https://github.com/nvmd/nixos-raspberrypi) adds a vendor kernel and works with nixos-anywhere, but not with its kexec mode. Sources: [NixOS wiki Pi family](https://wiki.nixos.org/wiki/NixOS_on_ARM/Raspberry_Pi), [Pi 5](https://wiki.nixos.org/wiki/NixOS_on_ARM/Raspberry_Pi_5). Direct. High. Inference: Pi 4 is the smoother NixOS path today; Pi 5 works but sits closer to the edge.
6. **Storage and fsync.** PostgreSQL's own manual warns that many SSDs "do not honor cache flush commands by default" and that the administrator must verify it, for example with `pg_test_fsync` or `diskchecker.pl`. Source: [PostgreSQL 18, Reliability](https://www.postgresql.org/docs/18/wal-reliability.html). Direct. ADR-0004's ordering depends on exactly this. microSD is widely reported as the fragile part of Pis under power loss ([LinuxBlog.io](https://linuxblog.io/raspberry-pi-storage-reliability/), secondary, opinion). Pi 5 has a PCIe 2.0 x1 port for an M.2 HAT, a power button and an RTC with external battery ([Raspberry Pi product page](https://www.raspberrypi.com/products/raspberry-pi-5/)). Inference: use NVMe (Pi 5) or a tested USB SSD (Pi 4), never the SD card for data, and run the fsync test before trusting it. No UPS means an outage is a crash-recovery event for Postgres and Sync.
7. **Tailscale and public IPs.** Tailscale connects through NAT, including carrier-grade NAT, and falls back to relay servers (DERP) when a direct path fails ([Tailscale, How NAT traversal works](https://tailscale.com/blog/how-nat-traversal-works), older engineering post). So no public IP or port forward is needed. Inference: phone on cellular to a Pi on a relayed path will be slower than a direct path; not measured.
8. **Building for aarch64-linux.** Crust lists `bun-linux-arm64` and `linux-arm64` targets. On arm64 hosts, building the host's own Bun binary needs `bun` on PATH ([Crust reference](https://crustjs.com/docs/modules/crust)). NixOS publishes an official aarch64 binary cache ([wiki](https://wiki.nixos.org/wiki/NixOS_on_ARM/Raspberry_Pi)). Not verified: that the pnpm 12 offline-fetch derivation and the Crust Bun patch work on aarch64-linux. The probe covers only x86_64-linux and aarch64-darwin. Inference: the work is a third `packages.<system>.os` output plus a builder (QEMU emulation on the desktop, or building on the Pi). The server needs it because the backup timers run the `os` CLI.
9. **Performance.** Pi 5 is a 2.4 GHz quad Cortex-A76 with up to 16 GB RAM (product page). Inference: an 8 GB Pi 5 is at least equal to the 4 GB shared-vCPU droplet for one user; Mail backfill is limited by Gmail quota (~100 messages/minute, ADR-0019), not CPU. A Pi 4 8 GB is probably adequate but slower. Not measured.
10. **Cost.** Raspberry Pi's official page lists the 16 GB Pi 5 at $305. The forum price summary (April 2026) lists Pi 5 8 GB at $175 and Pi 4 8 GB at $165 ([forum](https://forums.raspberrypi.com/viewtopic.php?t=397523)). The owner already has a Pi, so this is sunk. Extras (NVMe, HAT, 27 W supply) are not priced from a source.
11. **Hybrids.** (a) Pi primary plus R2: restore drills can use a temporary droplet billed per second ($0.03571/hour for the $24 size), so a drill costs cents. (b) Droplet primary plus Pi as a second restore target: restic can copy to the Pi over Tailscale; `rest-server --append-only` blocks deletion and overwrite, which is the same safety idea as R2 bucket locks ([restic/rest-server](https://github.com/restic/rest-server)). Inference: (b) gives a real second-provider exit path that ADR-0002's portability check wants, but it needs the aarch64 build from point 8.

### C. Cloudflare

12. **Workers.** Node compatibility is broad (`nodejs_compat` is on by default from compatibility date 2026-08-04), but `node:fs` is a memory-based virtual filesystem; `/tmp` is "unique to each request" and not persistent. Source: [Node.js compat](https://developers.cloudflare.com/workers/runtime-apis/nodejs/), [fs](https://developers.cloudflare.com/workers/runtime-apis/nodejs/fs/). Direct. High. A Worker cannot host the hub.
13. **Containers.** "All disk is ephemeral by default"; a sleeping instance restarts from a fresh image disk. Snapshots exist but are in public beta with pricing unannounced; FUSE-to-R2 is possible but "not SSD-like". Source: [Lifecycle of a Container](https://developers.cloudflare.com/containers/platform-details/architecture/) (the page the docs list as "Lifecycle"), [pricing](https://developers.cloudflare.com/containers/pricing/) (updated 2026-11-13). Direct. High. Postgres or the fsync hub on that disk would contradict ADR-0004.
14. **Price.** Workers Paid is $5 minimum. A 4 GiB `standard-1` container held on 24/7 is about $25.70 of memory plus about $1.40 of disk after included usage, plus the $5 plan, so about $32 before CPU or any database. This is my arithmetic from the pricing page rates ($0.0000025 per GiB-second, $0.00000007 per GB-second).
15. **Databases.** D1 caps at 10 GB with 30-day Time Travel; SQLite-backed Durable Objects have 30-day point-in-time recovery ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [DO storage](https://developers.cloudflare.com/durable-objects/best-practices/access-durable-objects-storage/)). Both are SQLite, not the Postgres/Drizzle/`@effect/sql-pg` choice in ADR-0003. Hyperdrive pools connections to an external Postgres and is included in Workers Paid ([pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/)); it needs a reachable database.
16. **"Nothing public".** Cloudflare's own docs say to use Tunnel "to publish an HTTP application on the public Internet", and Mesh as "the default connector for private access" ([Mesh](https://developers.cloudflare.com/mesh/), page dated 2026-09-16). So Tunnel plus Access leaves a public hostname behind a login, which breaks ADR-0002's "no public route" and "no separate OS login". Mesh meets the intent but requires the Cloudflare One client on the phone, desktops and agent machines: it replaces Tailscale rather than satisfying it. Zero Trust Free is limited to 50 users ([Cloudflare](https://www.cloudflare.com/plans/zero-trust-services/)). Direct and inference.
17. **What a Cloudflare build would redesign:** the hub's file store (object store plus metadata), the Mail/Calendar polling jobs (alarms/queues, not a long process), the ingress rules ADR-0014 gives Caddy, the Drizzle driver, Nix deploys, and the OpenTofu resources. Lock-in is high. Inference.

### D. Database

18. **PlanetScale Postgres.** Cheapest real tier is **PS-5 single node, $5/month**: 1/16 vCPU, 512 MiB, 10 GB disk included, 10 GB egress included, no HA. A 4 GiB single node (PS-40 arm64) is **$28**. HA starts at $15 (PS-5, three nodes). Backups every 12 hours, point-in-time recovery to within 5 minutes, stored in the same cloud and region; branch restores do not restore extensions and reset role passwords. Sources: [pricing](https://planetscale.com/pricing) (generated 2026-12-05), [Postgres pricing](https://planetscale.com/docs/postgres/pricing), [single node](https://planetscale.com/docs/postgres/cluster-configuration/single-node), [backups](https://planetscale.com/docs/postgres/backups). Direct. High. Extra-storage price per GB not read (endpoint not fetched).
19. **Private connectivity.** Connections are TLS over the public internet by default; private paths are AWS PrivateLink or GCP Private Service Connect only (flat $0.01/GB) ([PrivateLink doc](https://planetscale.com/docs/postgres/connecting/private-connections)). There is no Tailscale or DigitalOcean path. Direct. Inference: using it means the app runs inside an AWS/GCP VPC, a different architecture.
20. **Neon** (now "Lakebase Postgres"): usage-based Launch plan, "typical spend $15/mo", $0.106/CU-hour, $0.35/GB-month; scale-to-zero after 5 minutes (can be disabled); "private network" is listed under Scale only ([Neon pricing](https://neon.com/pricing)). **Supabase:** Pro $25 with 8 GB disk, daily backups for 7 days, point-in-time recovery a $100/month add-on, PrivateLink only on Team from $599 ([Supabase pricing](https://supabase.com/pricing)). Direct.
21. **Fit.** Inference: PlanetScale cannot replace the droplet because the Sync hub needs local disk anyway, so it adds $5–28 on top of $24 (over budget), adds a network round trip to every query and every Sync commit, adds a password where the plan has none, and leaves the independent-backup requirement (ADR-0017) unmet because its backups live with the same vendor. Its real advantage is 5-minute recovery; ADR-0017's 6-hour snapshots meet the stated 24-hour target but not that.
22. **Operator opinion.** Secondary sources agree that for one small database on a server you already pay for, self-hosting is usually much cheaper and the real cost is your hours ([SSD Nodes guide](https://www.ssdnodes.com/learn/managed-postgres-vs-self-hosted-vps), vendor-authored, treat as opinion). I found no neutral authority; low confidence.

### E. Object storage

23. **What the plan uses R2 for** (ADR-0017, ADR-0018, README):

| Use                                                  | A droplet | B Pi                      | C Cloudflare | Needs a bucket?                             |
| ---------------------------------------------------- | --------- | ------------------------- | ------------ | ------------------------------------------- |
| Restic repo of Postgres + Sync contents, 30-day lock | Yes       | Yes                       | Yes          | No: restic also speaks SFTP and rest-server |
| Designated computer's own restic repo, same bucket   | Yes       | Yes                       | Yes          | No, same reason                             |
| Restore-only key and scoped keys                     | Yes       | Yes                       | Yes          | Tied to the choice above                    |
| Encrypted OpenTofu state                             | Yes       | Yes (if OpenTofu is kept) | Yes          | No                                          |
| Restore drill source                                 | Yes       | Yes                       | Yes          | Any restic target                           |

24. **Is there a credible no-bucket design?** Yes: restic to a rest-server in append-only mode on the Pi, or SFTP to a storage-box host, with OpenTofu state in a git-committed encrypted file. Inference: it saves under $1/month (R2 stays inside its free tier at the current Atlas size, per ADR-0017), drops bucket-lock rules that OpenTofu declares today, and puts the independent copy in a home or a second paid account. B2 is the credible cheaper bucket at $6.95/TB-month ([Backblaze](https://www.backblaze.com/cloud-storage/pricing)) but R2 is already chosen and free at this size. Observation: ADR-0018 has OpenTofu create the R2 bucket that also holds its own state, a bootstrap loop the checklist does not mention.

## Cost and risk of complete combinations

| Combination                                                  | Monthly           | Main risk                                                                            | Rules broken                             |
| ------------------------------------------------------------ | ----------------- | ------------------------------------------------------------------------------------ | ---------------------------------------- |
| 1. Droplet + local Postgres + R2 (current)                   | ~$24              | One node; up to 6 h of data loss; $1 of headroom                                     | None                                     |
| 2. Same, plus Pi as second restore target                    | ~$24 + ~$1 power  | Extra aarch64 build work                                                             | None                                     |
| 3. Pi (NVMe) + local Postgres + R2, drills on a temp droplet | ~$1–2 + hardware  | Home power/internet outage stops everything; unproven drive flush; ADR-0002 reversed | ADR-0002 availability                    |
| 4. Droplet + PlanetScale PS-5 / PS-40                        | ~$29 / ~$52       | Public DB endpoint, over budget, latency                                             | Budget, "nothing public"                 |
| 5. Cloudflare Container + Hyperdrive + external Postgres     | ≥ ~$32 + database | Hub redesign, high lock-in                                                           | Tailscale-only, ADR-0003/0004 as written |

## What each option forces us to change in the documents

- **A (current):** nothing. Optional: note the OpenTofu/R2 bootstrap loop in ADR-0018.
- **B:** ADR-0002 (drop "independent of home power and internet"; say what a home outage means: hub offline, replicas work, web and polling stop); ADR-0018 (host, nixos-anywhere to deploy-rs-on-SD-image flow, no DigitalOcean Recovery Console, new last-resort recovery, OpenTofu droplet resource only for drills); README "Hosted deployment" (storage rule becomes SSD size and drive-flush test; verification adds `pg_test_fsync` and a pull-the-plug test; an `aarch64-linux` output and check); ADR-0019 (disk size now the SSD's); ADR-0017 (timer unchanged, restore drill target changes).
- **C:** ADR-0002 (Cloudflare Mesh replaces Tailscale), ADR-0003 (Postgres no longer local, or SQLite), ADR-0004 (hub store redesigned), ADR-0014 (Caddy admission rules move into Worker/Access), ADR-0017/0018 and the README (no NixOS server, no deploy-rs, no `os-api` units).
- **D:** ADR-0003 (database over the network with credentials), README server layout (no Unix-socket peer auth, new secret), ADR-0017 (backups from a remote DB; still restic), ADR-0018 (budget).

## Contradictions

- Pi 5 16 GB price: Raspberry Pi's own page shows $305; two third-party news items (iMasters, HWBusters) claim a 3 Nov 2026 rise to $385. I trust the official page; the 8 GB price ($175) is April data and may be stale.
- None found on the Cloudflare or PlanetScale technical facts.

## Missing evidence

- No latency measurements (droplet to PlanetScale, phone to Pi over DERP). No `pg_test_fsync` result for any drive. No test of NixOS on the owner's actual Pi model.
- Not read: PlanetScale's per-GB storage rate, R2's consistency guarantee, OpenTofu's state-encryption docs, Cloudflare Mesh's free-tier terms, whether the Crust/pnpm Nix package builds on aarch64-linux.
- Pi extras (NVMe, HAT, supply) and electricity cost are my estimates, not sourced.

## Open questions for the owner

1. Which Pi model do you own (4 or 5), and is a home outage of a few hours acceptable for the hub, the web app and Mail/Calendar polling?
2. Do you want the Pi only as a second restore target (combination 2), which keeps ADR-0002 intact?
3. Is 6-hour backup granularity enough, or do you want WAL archiving for minutes-level recovery on the droplet?
4. Keep R2, or accept a Pi/SFTP backup target to drop the Cloudflare bucket and its bootstrap loop?

## Recommendation

Choose combination 1 now, and add the Pi as a second restore target later (combination 2) once the aarch64-linux build exists.

- **Strongest reason for:** it is the only combination that meets every ADR rule at once, with Postgres and the Sync hub on a real local disk and nothing public.
- **Strongest reason against:** about $288 a year, 96% of the budget, for something a Pi he already owns could probably do for about a dollar a month.

## Sources

- Kept: DigitalOcean droplet pricing; Cloudflare R2, Workers, Containers, Durable Objects, D1, Hyperdrive, Mesh, Node compat, bucket-lock docs; PlanetScale pricing, Postgres pricing, single-node, backup and private-connection docs; Neon and Supabase pricing; Tailscale pricing and NAT-traversal post; NixOS wiki Pi pages and nvmd/nixos-raspberrypi; Raspberry Pi product page and forum price summary; PostgreSQL 18 reliability chapter; Crust reference; restic/rest-server; Backblaze pricing.
- Rejected or deprioritised: SSD Nodes, Estuary, Nearbase, LinuxBlog (vendor-written or opinion, used only as opinion); iMasters/HWBusters (third-party price claims that conflict with the official page); PricingSaaS (stale aggregator).

Note: the PlanetScale pricing page embeds a public read-only database credential for its price catalogue. I did not use it.

I skipped: any measurement or install, and verification of the aarch64 Nix build. The biggest risk to this brief is point 6: a Pi's drive flush behaviour and the home-power question decide option B, and neither could be checked from documents.
