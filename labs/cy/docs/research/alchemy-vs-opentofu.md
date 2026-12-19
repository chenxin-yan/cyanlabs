# Alchemy vs OpenTofu + terranix for the cloud-resource layer

Checked 5 Dec 2026. "V" = read in a primary source. "I" = my inference.

## Answer in three sentences

Keep OpenTofu generated with terranix. Alchemy is now an Effect-native tool, but it is still beta (`2.0.0-beta.88`, 3 Dec 2026), has no published Tailscale provider, and replaces a droplet when its size changes. The third ADR-0018 reason (coupling infra to runtime code) is weaker than written, because Alchemy can declare infrastructure alone. The first two reasons still hold. Revisit only if hosting moves to Cloudflare Workers, or if Alchemy reaches 1.0 with a maintained Tailscale provider.

## Comparison

|                                   | Alchemy 2 (`alchemy` + `@alchemy.run/*`)                                                                    | OpenTofu + terranix (current plan)                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Stability                         | Beta. README: "v2 is in beta. Expect breaking changes." 14 betas in 15 weeks, most listing breaking changes | OpenTofu 1.13.11 (30 Nov 2026), 1.12.x still patched. Providers are 0.x or 5.x but long-lived                              |
| Licence                           | Apache-2.0                                                                                                  | OpenTofu MPL-2.0. Providers: Cloudflare Apache-2.0, DigitalOcean MPL-2.0, Tailscale MIT. terranix GPL-3.0 (generator only) |
| DigitalOcean droplet              | Supported (`@alchemy.run/digitalocean` beta.88). Size change replaces the droplet                           | Official provider v2.109.0 (20 Nov 2026). Size change resizes in place (`resize_disk`)                                     |
| R2 bucket + lock rules            | Supported (`locks` on `Cloudflare.R2.Bucket`)                                                               | Official `cloudflare_r2_bucket_lock` (provider v5.30.0, 5 Dec 2026)                                                        |
| R2 access keys                    | Supported as `AccountApiToken`; the S3 secret (SHA-256 of token value) is derived by us                     | Same: `cloudflare_account_token`, same derivation                                                                          |
| Cloudflare DNS                    | Supported (`Cloudflare.DNS.Record`)                                                                         | Supported (`cloudflare_dns_record`)                                                                                        |
| Tailscale policy, tags, auth keys | No first-party provider. One community prototype, unpublished                                               | Official `tailscale/tailscale` v0.30.0 (13 Nov 2026), MIT                                                                  |
| State encryption                  | Secrets only. Needs a KMS or passphrase layer. Everything else stays readable                               | Whole state and plan encrypted (AES-GCM, passphrase or KMS/OpenBao)                                                        |
| Drift                             | `alchemy drift`, exit code 2 on drift                                                                       | `tofu plan` refreshes by default; `-refresh-only`; `-detailed-exitcode`                                                    |
| Import                            | `--adopt`; recovery of tagged resources is automatic                                                        | `import` blocks, preview in plan                                                                                           |
| Destroy safety                    | `RemovalPolicy.retain()` / `protect()`                                                                      | `lifecycle { prevent_destroy }` (not re-fetched; page 404'd)                                                               |
| Runs on pinned Nix toolchain      | Node 24.11.1+ and an npm tree (7.5 MB package, `rolldown`); no Nix story documented                         | `terranix.flakeModule` gives `nix run .#x`, `.plan`, `.destroy`                                                            |
| If abandoned                      | Fork the code; state format is Alchemy-specific                                                             | Generated `config.tf.json` is plain OpenTofu input                                                                         |

## Evidence

### 1. What Alchemy is today

- **V — one project, not two.** `alchemy-effect` is superseded. The `alchemy` npm package is now the Effect-native v2: `latest` is `2.0.0-beta.88`, `next` is `2.0.0-beta.72`. `alchemy-effect` stops at `0.12.0`. The v1 async/await version lives at v1.alchemy.run. Sources: [npm dist-tags](https://registry.npmjs.org/-/package/alchemy/dist-tags), [alchemy-effect dist-tags](https://registry.npmjs.org/-/package/alchemy-effect/dist-tags), [migration guide](https://alchemy.run/migrating-from-v1).
- **V — stability.** The repo README says "alchemy v2 is in beta. Expect breaking changes." ([README](https://github.com/alchemy-run/alchemy)). Releases: beta.74 on 21 Aug, beta.80 on 2 Oct, beta.84 on 22 Oct, beta.88 on 3 Dec ([releases API](https://api.github.com/repos/alchemy-run/alchemy/releases)). beta.88's first listed change is a breaking one ("Pin distilled to main"). beta.84 split the package into one package per provider and renamed state-store commands.
- **V — requirements.** Node 24.11.1+ or Bun ([getting started](https://alchemy.run/getting-started)). Peer dependency `effect ~4.2.0`, and `@effect/platform-node ~4.2.0` ([package metadata](https://registry.npmjs.org/alchemy/2.0.0-beta.88)). That matches our Effect 4.2.0. The DigitalOcean provider sits on `@distilled.cloud/*` SDKs at `1.0.0-rc.23`, so there are release candidates under the beta ([package metadata](https://registry.npmjs.org/@alchemy.run/digitalocean/latest)).
- **V — project health.** 2,314 stars, 737 open issues, pushed 5 Dec 2026, three npm maintainers ([GitHub API](https://api.github.com/repos/alchemy-run/alchemy)).
- **V — state.** Default is local `.alchemy/` JSON, to be gitignored. Remote options: Cloudflare (a Worker with a Durable Object, deployed on a `workers.dev` subdomain), AWS, GCP, or Postgres with advisory locks. Encryption covers secrets only: "Everything else in a record stays readable". `passphraseEncryption()` exists but "losing it loses them" ([state store docs](https://alchemy.run/state-store)). No R2 or plain-S3-on-R2 store is documented.
- **V — secrets.** Read from `effect/Config` (dotenv, env vars, Doppler, Infisical, 1Password) ([llms.txt](https://alchemy.run/llms.txt)).
- **V — custom resource.** Declare a `Resource<Type, Props, Attrs>` and write a provider layer with `reconcile`, `delete`, `list`, and optionally `diff`, `read`, `lookup`. A test harness with an in-memory stack is included ([custom provider](https://alchemy.run/infrastructure-as-code/custom-provider)).
- **I —** a Tailscale resource would be a few hundred lines. But one page of that tutorial still uses `Effect.catchAll`, a v3 name. That suggests docs lag the code.

### 2. Provider coverage

| Need              | Alchemy                                                                                                                                                                                                                                                  | Source                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Droplet           | Supported. `name`, `tags`, `ipv6` update in place; "a change to any other property replaces the droplet" (new one created before old deleted, unless it holds volumes)                                                                                   | [Droplets reference](https://alchemy.run/providers/digitalocean/reference/droplets) |
| R2 bucket + locks | Supported (`Age`, `Indefinite`, `Date` conditions)                                                                                                                                                                                                       | [Bucket reference](https://alchemy.run/providers/cloudflare/r2/bucket)              |
| R2 keys           | Supported via `AccountApiToken` (`token.value`). R2 S3 keys are the token id plus SHA-256 of the value ([Cloudflare docs](https://developers.cloudflare.com/r2/api/tokens/)). I did not confirm Alchemy exposes the token id                             | [ApiToken reference](https://alchemy.run/providers/cloudflare/apitoken)             |
| DNS records       | Supported, adopt-by-exact-match                                                                                                                                                                                                                          | [DNS reference](https://alchemy.run/providers/cloudflare/dns)                       |
| Tailscale         | Community only: `joelhooks/alchemy-tailscale`, MIT, created 25 Oct 2026, 28 stars, not on npm. It calls itself "an unpublished provider prototype"; tests use synthetic fixtures only; DNS is read-only; the auth-key secret must go to a sink you write | [repo](https://github.com/joelhooks/alchemy-tailscale)                              |

The prototype's README says Alchemy beta.84's state encoder "would write their plaintext to state" for `Redacted` values. Later betas added a `StateEncryption` layer, so this may be fixed. I did not test it.

### 3. The current plan

- **V — OpenTofu.** v1.13.11 on 30 Nov 2026 and v1.12.13 the same day. 31,083 stars, MPL-2.0 ([releases](https://api.github.com/repos/opentofu/opentofu/releases), [repo](https://api.github.com/repos/opentofu/opentofu)).
- **V — providers.**
  - Cloudflare v5.30.0 (5 Dec) and v4.52.11 (30 Nov): the `cloudflare/` org maintains both ([releases](https://api.github.com/repos/cloudflare/terraform-provider-cloudflare/releases)).
  - DigitalOcean v2.109.0 (20 Nov), with roughly weekly to fortnightly releases ([releases](https://api.github.com/repos/digitalocean/terraform-provider-digitalocean/releases)).
  - Tailscale v0.30.0 (13 Nov). It is 0.x, but v0.29.0 to v0.29.2 came in May and v0.28.0 in Feb, so it is maintained, not frantic ([releases](https://api.github.com/repos/tailscale/terraform-provider-tailscale/releases)).
- **V — resources exist:** [`cloudflare_r2_bucket_lock`](https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs/resources/r2_bucket_lock), [`cloudflare_account_token`](https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs/resources/account_token), [`cloudflare_dns_record`](https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs/resources/dns_record), [`tailscale_tailnet_key`](https://registry.terraform.io/providers/tailscale/tailscale/latest/docs/resources/tailnet_key). The `tailscale_acl` page I fetched was truncated, so I did not read the resource text (I saw only its page title).
- **V — state encryption.** Whole state and plan files, AES-GCM, key from passphrase, AWS/GCP/Azure KMS or OpenBao, `fallback` blocks for key rotation, `enforced = true` ([docs](https://opentofu.org/docs/language/state/encryption/)).
- **V — terranix.** 2.9.0 (28 May 2026). The previous release, 2.8.0, was Oct 2024. 556 stars, 20 open issues, last push 14 Nov 2026, GPL-3.0. The flake module gives `nix run .#name`, `.plan`, `.destroy`, `.init` ([releases](https://api.github.com/repos/terranix/terranix/releases), [flake docs](https://terranix.org/docs/getting-started/flake-modules/)). **I —** slow cadence is acceptable because it only turns Nix into JSON.

### 4. Developer experience at this scope

Four resource kinds, rarely changed, one operator.

- **Type safety and elegance: Alchemy wins.** One typed TypeScript program, Effect idioms, no HCL, no string references. terranix gives Nix module checking, not provider-schema type safety. **I —** for four resource kinds this is nice, not decisive.
- **Plan quality:** both print create/update/replace/delete lists. Alchemy's `diff` is per provider, so quality varies by provider. OpenTofu's diff is uniform and its provider schemas are mature.
- **Drift and import:** both adequate (table above). OpenTofu's `import` blocks are more explicit. Alchemy's automatic adoption by ownership tag is convenient but only works if the provider can prove ownership.
- **Destroy safety, droplet-specific.** Our server holds Postgres on its local disk. In Alchemy a droplet size change is a replacement, so growing the disk later (ADR-0018 says "the owner resizes the droplet") would create a new droplet, then delete the old one. `RemovalPolicy.protect()` blocks that, but then there is no in-place resize path at all. OpenTofu resizes in place. **I —** OpenTofu is the safer shape for a stateful single host. (In OpenTofu, `user_data` changes still force a new droplet, so `ignore_changes` is needed there.)
- **Pinned Nix toolchain: terranix wins.** Alchemy needs an npm tree and Node 24.11.1+. It could run in the dev shell but is not Nix-native. **I —** ADR-0018 and README both say "no JavaScript infrastructure workspace". Alchemy would require reversing that.
- **Abandonment.** terranix dying costs a commit of generated JSON. Alchemy dying costs rewriting every resource and re-importing, though the Apache-2.0 licence lets us fork. **I —** terranix/OpenTofu has a much lower exit cost.

### 5. Server and Workers

- The NixOS server and deploy-rs are unchanged either way. Alchemy would only replace the `nix run` cloud-resource step.
- **If hosting moves to Cloudflare Workers, Alchemy gets much stronger.** It is built for Workers (R2, D1, Durable Objects, `Cloudflare.Website.SvelteKit`) and `Cloudflare.state()` lives in the same account. Deploying code and infrastructure in one program becomes the point, which reverses reason 3. We would then not use DigitalOcean or the Droplet limitation, and Tailscale may matter less. The same OpenTofu Cloudflare provider can still declare buckets, DNS and tokens, but Worker deployment would fall to wrangler or Alchemy. **I —** the verdict should be re-run then. Two cautions, both outside this lane: ADR-0004's fsync-on-ordinary-files hub does not map onto Workers storage, and Workers are public by default, so "Tailscale only" needs an Access or Tunnel design.

### 6. The three ADR-0018 reasons

| Reason                                   | Still true?                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Still beta                               | **Yes.** `2.0.0-beta.88`, breaking changes in recent releases, RC SDKs underneath                                                                                                                                                                                                                                    |
| No Tailscale provider                    | **Mostly yes.** No first-party package. A community prototype exists but is unpublished, 6 weeks old, fixture-tested only                                                                                                                                                                                            |
| Couples infra to runtime code (ADR-0008) | **Weaker than written.** Alchemy can declare Droplet, R2, DNS and tokens with no Worker or runtime. The coupling is optional. The real cost is a JS infra workspace and a hard `effect ~4.2.0` peer range. That would bring a second prerelease (README allows only Drizzle RC), so ADR-0020 would need an exception |

## What each option forces us to change

**Stay (OpenTofu + terranix):** nothing in the documents. Optional: add an evidence note to ADR-0018 with this date's versions.

**Switch to Alchemy:**

- ADR-0018: rewrite "Cloud resources" and "Secrets"; remove the Alchemy rejection.
- README layout and "Hosted deployment": add an infra workspace; reverse "There is no JavaScript infrastructure workspace"; replace `nix run` plan/apply and "State is encrypted (OpenTofu state encryption) in R2".
- ADR-0008: the closing sentence about OpenTofu living "outside application packages".
- ADR-0020 and README tool policy: a second prerelease exception, and Alchemy's `effect ~4.2.0` constraint added to the one-Effect-copy rule.
- ADR-0017: the restore drill's "temporary droplet created by OpenTofu".
- New work: write and test a Tailscale provider, or adopt the prototype; choose a state store.

## Recommendation

Stay with OpenTofu + terranix. It wins on stability, coverage (every resource has an official provider), whole-state encryption, in-place droplet resize, Nix integration and exit cost. Alchemy wins only on elegance.

**What would have to be true for Alchemy to win:**

1. Alchemy v2 reaches a stable release, or its Droplet, R2, DNS and token providers go several months without breaking changes.
2. A maintained Tailscale provider (ACL, tags, auth keys) is published and tested against a real tailnet.
3. Droplets can resize in place, or the project accepts `protect()` and no resizing.
4. Whole-state encryption exists, or the owner accepts secrets-only encryption.
5. A state store fits the rules: no public Worker, and not our own Postgres.
6. The owner accepts a JS infra workspace.

Or: hosting moves to Workers, so the application and infrastructure are meant to be one program.

## Open questions for the owner

1. Would you accept a JS infra workspace and a second beta dependency for nicer types? That is a taste call, not a technical one.
2. Where would Alchemy state live? `Cloudflare.state()` deploys a `workers.dev` Worker (bearer-token protected), which sits oddly with "nothing reachable from the public internet". Local state is gitignored and so lost with the laptop.
3. If the Workers lane wins, should this decision be re-run then?

## Missing evidence

- Whether the Alchemy Droplet can ignore `userData` or `image` changes. The docs list none.
- Whether Alchemy's R2 token output exposes the token id.
- Whether OpenTofu's S3 backend can lock on R2, and whether the R2 state bucket created by the same state is a bootstrap problem. Both are unchanged from the current ADR and not re-verified.
- The pinned nixpkgs revision's availability of the three providers. I did not check it.
- Provider bug trackers. I did not review known issues in Cloudflare v5.
- `tailscale_acl` resource text (the fetch was truncated).
- Alchemy's `RemovalPolicy` and OpenTofu's `prevent_destroy` against live resources. Nothing was installed or run.

## Sources

Kept: alchemy.run docs (state store, custom provider, lifecycle, drift, adopting, getting started, provider references); GitHub repo and releases for Alchemy, OpenTofu, terranix and the three OpenTofu providers; npm registry; OpenTofu encryption, plan and import docs; Terraform Registry resource pages; Cloudflare R2 token docs; `joelhooks/alchemy-tailscale`.
Rejected: third-party blog summaries and search snippets (used only for discovery).
