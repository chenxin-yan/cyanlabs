# Research: Elysia 2 + Iris ("live queries") — should Cy change its live-view plan?

Date of research: 11 December 2026.

## Summary

Elysia 2 is not stable. It is at 2.0.0-rc.9 (npm, 10 Dec 2026), and `latest` is still 1.4.32. Iris is real, built by Elysia's author, and cannot be evaluated yet. It is unreleased, invite-only, and has no public repo, docs, licence or npm package that I could find. The only evidence is the author's posts, and they describe in-app dependency tracking through an ORM wrapper, not database-level live queries. **Keep the plan and watch.** Adopting Iris would mean replacing Effect HttpApi, adding a second prerelease and depending on closed code. In return Cy would get automatic invalidation keys, which the hint stream gets from a few hand-named keys.

## Findings

### 1. What Elysia 2 is

1. **Claim:** Elysia 2 ("DayDream") is a full rewrite, published as prereleases. It is not stable.
   - npm dist-tags: `latest` 1.4.32 (2026-11-11), `rc` 2.0.0-rc.9 (2026-12-10T23:04Z), `next` 2.0.0-beta.32, `experimental` 2.0.0-exp.64.
   - Timeline from the registry `time` field:
     - first beta, 2.0.0-beta.0: 2026-07-30
     - beta.32: 2026-10-15
     - rc.0: 2026-10-19
     - rc.9: 2026-12-10
   - The GitHub releases page lists only 1.x tags. The 1.4.30 note says "1.4.x will only publish security updates, no new features."
   - **Sources:** [npm registry: elysia](https://registry.npmjs.org/elysia), [rc.9 metadata](https://registry.npmjs.org/elysia/rc), [GitHub releases](https://github.com/elysiajs/elysia/releases).
   - **Support:** direct evidence. **Confidence:** high.

2. **Claim:** The maintainer says the RC is stable but will stay RC until more stress testing is done. There is no stable date.
   - Quote (11 Dec 2026): "You can always use Elysia 2 RC ... I haven't done every stress test case I can think of yet ... Elysia 2 RC is stable, and I'm pretty sure of it."
   - The beta blog says the "beta" label was kept "until significant portions of plugin has been migrate[d]".
   - **Sources:** [SaltyAom post, 11 Dec 2026](https://x.com/saltyAom/status/2131197198897696800), read via the fxtwitter mirror because x.com returned 403; [blog: Elysia 2 beta](https://elysiajs.com/blog/elysia-20).
   - **Support:** direct. **Confidence:** high.

3. **Claim:** Licence, maintainer and runtime.
   - Licence: MIT.
   - Maintainer: a single npm maintainer, SaltyAom (`aomkirby123`). The blog credits sponsors, "especially Jarred Sumner", for making full-time maintenance possible.
   - Runtime: Elysia 2 is "optimize for Bun" but "NOT 'only run on Bun'".
   - Node: Elysia 2.0.0-rc.9 declares `engines.node >=22.18`, so Node 26 is allowed. Running on Node needs the separate adapter `@elysia/node`, built on srvx and crossws. Its `rc` tag is 2.0.0-rc.2. The blog's benchmark shows Elysia on Node at about 94k req/s.
   - WebSocket on Node is a separate import. The blog does not mention SSE.
   - Not verified: whether anyone tests Elysia 2 specifically on Node 26. The rc.9 package was published from a Node 26.12.1 environment, which is not a test claim.
   - **Sources:** [rc.9 metadata](https://registry.npmjs.org/elysia/rc), [@elysia/node](https://registry.npmjs.org/@elysia/node), [blog](https://elysiajs.com/blog/elysia-20).
   - **Support:** direct. **Confidence:** high, except Node 26 testing (low).

4. **Claim:** Elysia 2 has breaking changes against 1.x. A codemod is provided and claimed to cover about 95%.
   - Changes listed include route parameter order, a new `.error(Class, handler)` API, the removal of `resolve`, `on*` renames, and a new WebSocket API.
   - **Source:** [blog](https://elysiajs.com/blog/elysia-20).
   - **Support:** direct. **Confidence:** high.

### 2. What "Iris" is

5. **Claim:** The claim most likely means SaltyAom's unreleased library "Iris".
   - The author calls it "a sync engine" and "kind of a sync engine library".
   - He says it will be "released alongside Elysia 2" (6 Dec 2026).
   - There are no public docs or releases. The Elysia blog and the `kiana` branch (Elysia 2) contain no mention of "iris" (checked the full blog text and searched the branch tree).
   - The README/CHANGELOG contents of that branch were not searched, only the cloned tree listing.
   - Other "Iris" results (InterSystems IRIS, IRIS+ video analytics) are unrelated.
   - **Sources:** [Iris is a sync engine, 24 Aug 2026](https://x.com/saltyAom/status/2091806008465293754), [Iris is kind of a sync engine library, 19 Aug 2026](https://x.com/saltyAom/status/2090072818189033711), [released alongside Elysia 2, 6 Dec 2026](https://x.com/saltyAom/status/2129666026614960145). All read via the fxtwitter mirror.
   - **Support:** direct, plus interpretation (that this is the claim's "Iris"). **Confidence:** high that this is the project, since it is the only Elysia-related Iris.

6. **Claim:** Iris is closed and invite-only right now.
   - 4 Dec: "Open Source soon".
   - 6 Dec: "Will hand out a private invite soon".
   - 7 Dec: the first invitations went out. Recipients should be able to "keep private key for a few weeks (you can talk about it publicly but can't share library file or private link)".
   - Not found: a GitHub repo under github.com/SaltyAom (I listed the repositories tab; there is no Iris), and a public npm package. The first name I checked, `@elysia/iris`, returned "Not found". Three more names (`@elysiajs/iris`, `elysia-iris`, `@iris/elysia`) came back with identical 21-character responses; I read only the first in full and infer the rest are also "Not found".
   - Licence: unknown. No release date has been given.
   - **Sources:** [4 Dec](https://x.com/saltyAom/status/2128943766149165170), [7 Dec invitation post](https://x.com/saltyAom/status/2129974636079427816), [SaltyAom GitHub repositories](https://github.com/saltyaom?tab=repositories).
   - **Support:** direct for the posts; the absence of a repo or package is a negative finding. **Confidence:** high.

### 3. How the live queries work (from the author's posts only)

7. **Claim:** Iris detects changes in the application layer, not in the database, and it is not Postgres-specific.
   - The author's 4 Dec thread says the ORM integration works in four steps:
     1. Read the database schema.
     2. Create a dependency graph.
     3. "Keep track of what changes via ORM usage".
     4. "Diff and broadcast to client (and optional cross node)".
   - It is application-level: "no trigger, no view, no database extension", and no sidecar or new deployment.
   - Initial release is said to support Drizzle, Prisma and Kysely with SQLite, Postgres and experimental MySQL.
   - It cannot read raw SQL: "it can't guess raw SQL query (at least not yet), only support query via ORM". The escape hatch is "explicit key annotation".
   - Precision is traded for simplicity: "can't get as precise fine-grained reactivity as Convex or ElectricSQL". When it cannot narrow a change it reruns a region: "might rerun more than necessary but it doesn't go stale".
   - The usage pattern is "Wrap your ORM with Iris proxy, and tell Elysia to 'live'". It claims support for scope, predicate, pagination, relation and range.
   - It does not require a database at all, and "doesn't even require Elysia".
   - **Sources:** [thread, 4 Dec 2026](https://x.com/saltyAom/status/2128951297240146428), [4 Dec video post](https://x.com/saltyAom/status/2128943766149165170), [24 Aug](https://x.com/saltyAom/status/2091806008465293754), [27 Nov gist](https://x.com/saltyAom/status/2126267106803257570).
   - **Support:** direct (author's own claims, unverified by running code). **Confidence:** medium. The claims are specific and consistent, but nothing is verifiable.

8. **Claim:** Transport, client requirements, consistency model, authorisation and production components are not documented anywhere I could find.
   - The only hints are "diff and broadcast to client", "dependency tracking, caching, scheduler" and "Elysia DX and end-to-end type safety".
   - Not found: whether it uses WebSocket or SSE, what the client needs, any ordering or consistency guarantee, how authorisation works, and what must run beyond the app and Postgres.
   - Researcher inference only: because it is app-level, a single Node process plus Postgres would likely suffice. "Optional cross node" suggests a pub/sub for multiple instances. This is not stated by the source.
   - **Support:** the gap is a negative finding; the inference is labelled. **Confidence:** high that the gap exists.

### 4. Status and maturity

9. **Claim:** Iris has no issue tracker, no release notes and no stated breaking-change policy because it has no public repo.
   - Its own author says the first invitees are a "few weeks" private test. The description of the work: built "for 6 months" and "quite ready, just few more finishing touch" (6 Dec).
   - Elysia 2 itself has had 10 RCs since 19 Oct and about 44 prereleases of all kinds since July.
   - **Sources:** [7 Dec invitation post](https://x.com/saltyAom/status/2129974636079427816), [npm time field](https://registry.npmjs.org/elysia).
   - **Support:** direct plus negative finding. **Confidence:** high.

### 5. Fit with Cy

10. **Claim:** Elysia 2 + Iris cannot be added alongside Effect HttpApi as the live-query layer. Using it as designed replaces HttpApi, and there is no Effect integration.
    - Iris is positioned as "tell Elysia to live" on routes, with Eden types. Using it as designed means Elysia owns the HTTP contract.
    - The author said on 6 Apr 2026 that Effect will not go into Elysia core for a foreseeable future (under 1.5 years). He said "the best we can do is a separate plugin for Effect". I found no such plugin or Iris–Effect adapter.
    - He also said Elysia type inference is "still not fast enough (>300ms)" at over 100 routes, and that Effect would make it slower.
    - What Cy would lose by moving to Elysia 2:
      - The generated `HttpApiClient` is replaced by Eden.
      - Effect typed errors in the E channel are replaced by Elysia's `.error(Class)` inference.
      - Layers and services are replaced by `derive`/`macro`/decorate, so the request-admission middleware would need rewriting.
      - Effect SQL transactions and the Reactivity service are not integrated with Iris.
    - Researcher inference: Elysia's "doesn't even require Elysia" claim suggests the Iris core could in principle be called from Effect code. Nothing public shows this, and the Drizzle adapter is described as an ORM proxy. Whether it works with Drizzle 1.0's native Effect driver is unknown.
    - **Sources:** [no-Effect-in-core post, 6 Apr 2026](https://x.com/saltyAom/status/2040979640760864931) (and the post it quotes), [Iris + ORM post, 4 Dec 2026](https://x.com/saltyAom/status/2128943766149165170), [24 Aug](https://x.com/saltyAom/status/2091806008465293754).
    - **Support:** direct for the quotes; interpretation for the losses. **Confidence:** high that HttpApi would be replaced; low on the standalone-use inference.

### 6. Honest comparison with Cy's hint stream

11. **Claim:** For a single-user, single-process system, Iris would mostly add automatic key derivation and diffs. Cy's hint stream gets the same invalidation guarantee from hand-named keys.
    - The Iris mechanism (app-level tracking, one process, rerun when unsure) is the same shape as Cy's plan. Cy's keys are manual and Iris's are derived from ORM usage.
    - Gains Cy would get: auto-derived dependencies (no key-naming mistakes) and server-side diffs. Diffs save bandwidth, which does not matter on one user over Tailscale.
    - Costs:
      - Replace Effect HttpApi, the typed client, the Crust CLI client and the admission middleware.
      - Add a second prerelease (Elysia 2 RC) on top of the Drizzle RC, against the owner's "exactly one prerelease" rule.
      - Depend on closed code with an unknown licence, against "FOSS only" and "no vendor lock-in".
      - Cy's plan breaks for raw SQL, because Iris cannot track it (see finding 7).
      - Single maintainer.
    - The remaining risk in Cy's own plan is a key left unpublished after a write, producing a stale view. Mitigations are Cy's: keep the slow polling fallback, and keep the key list small and tested.
    - **Support:** interpretation / researcher inference. **Confidence:** medium.

## Contradictions

- **Whether DB-client writes are detected.** 23 Aug 2026: "Even an update from a database client would sync automatically" ([post](https://x.com/saltyAom/status/2091670493086810466)). 4 Dec 2026: changes are tracked "via ORM usage", with "no trigger, no view, no database extension" ([post](https://x.com/saltyAom/status/2128951297240146428)). These two statements conflict or refer to different mechanisms. The 23 Aug quote is from the quoted tweet inside the 24 Aug fxtwitter result; I did not verify the video. Unresolved.
- **Drizzle support status.** 23 Aug: "Iris now has adapter for Drizzle, Prisma, and Kysely". 29 Nov: Prisma and Kysely work and "Drizzle as experimental" ([post](https://x.com/saltyAom/status/2127152924329660786)). Read as later and more cautious. Drizzle is Cy's ORM.
- **"Stable".** The author says "Elysia 2 RC is stable" while keeping the RC tag and `latest` on 1.4.32. This is a stated intent, not a contradiction of facts.

## Missing evidence

- Any public Iris code, docs, licence, transport, auth model, or consistency semantics.
- Whether Iris works with Drizzle 1.0's native Effect driver, or without Elysia.
- A release date for Elysia 2.0.0 or Iris.
- Elysia 2 test coverage on Node 26, and its SSE support (not covered in the blog).
- The GitHub issue tracker for Elysia 2 was not surveyed (the issues query page failed to load).
- I read tweets through the fxtwitter mirror rather than x.com, and I did not watch the demo videos.

## Sources

- Kept: [Elysia 2 beta blog](https://elysiajs.com/blog/elysia-20) — official statement of scope, breaking changes and beta intent; no date shown on the page and no Iris mention.
- Kept: [npm registry: elysia](https://registry.npmjs.org/elysia) — exact versions, dist-tags and publish times.
- Kept: [npm: elysia rc.9](https://registry.npmjs.org/elysia/rc) — engines, licence, peer deps.
- Kept: [npm: @elysia/node](https://registry.npmjs.org/@elysia/node) — Node adapter versions.
- Kept: [GitHub releases](https://github.com/elysiajs/elysia/releases) — only 1.x releases; 1.4.x is security-only.
- Kept: SaltyAom's posts, via the fxtwitter mirror — the only Iris material:
  - [24 Aug](https://x.com/saltyAom/status/2091806008465293754)
  - [27 Nov](https://x.com/saltyAom/status/2126267106803257570)
  - [4 Dec video post](https://x.com/saltyAom/status/2128943766149165170)
  - [4 Dec thread](https://x.com/saltyAom/status/2128951297240146428)
  - [6 Dec](https://x.com/saltyAom/status/2129666026614960145)
  - [7 Dec](https://x.com/saltyAom/status/2129974636079427816)
  - [11 Dec](https://x.com/saltyAom/status/2131197198897696800)
  - [6 Apr, Effect](https://x.com/saltyAom/status/2040979640760864931)
- Kept: [SaltyAom GitHub repositories](https://github.com/saltyaom?tab=repositories) — shows no Iris repo.
- Rejected/deprioritised: Reddit and blog posts about Elysia 2 beta — secondary; InterSystems IRIS and IRIS+ results — unrelated.

## Next steps

- Re-check in about 2–4 weeks: npm for any Iris package, Elysia `latest` tag, and the Elysia blog.
- If Iris goes public, read the source for three things: the change-detection mechanism, the transport, and whether the core works without Elysia.

## Recommendation

**Keep the plan and watch.** Do not change anything now.

Facts that decide it:

1. Iris is invite-only and closed. There is no public source, docs, licence or npm package, so it cannot be evaluated, and it conflicts with the "FOSS" and no-lock-in rules.
2. Using it means replacing Effect HttpApi with Elysia 2 (still an RC) and losing the typed Effect client, typed errors, layers and the admission middleware. The maintainer has said he will not add Effect to Elysia core in under 1.5 years.
3. Its mechanism is app-level change tracking through an ORM wrapper, with no triggers and no raw-SQL tracking. That is the same shape as Cy's hint stream, with the keys derived automatically.

Trigger for a second look: Iris published as open source (public repo and licence) with documented standalone use that works with Effect and the Drizzle 1.0 Effect driver without requiring Elysia. Elysia 2.0.0 reaching `latest` matters only if that happens.

Not checked: Effect 4.2's own Reactivity/SSE details were not re-verified here, since the plan is already decided.
