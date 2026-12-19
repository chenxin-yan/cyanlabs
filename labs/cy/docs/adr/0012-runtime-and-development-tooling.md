---
status: accepted; refreshed by ADR-0020
---

# Node LTS and an integrated Vite+ development toolchain

**[ADR-0020](0020-node-26-vpx-and-dependency-exceptions.md) selects Node 26, replaces the Nub runner candidate with Vite+'s `vpx`, narrows prerelease exceptions to Drizzle and records a narrow Vite peer exception.**

The owner prioritizes lifetime maintenance, integrated developer experience and modern tooling. Choose Node LTS for applications, pnpm for dependencies, and project-local Vite+ with Vite Task as the sole orchestrator. This supersedes the Bun runtime/workspaces and Turborepo selections in [ADR-0003](0003-tech-stack.md) and [ADR-0008](0008-monorepo-contract.md), not their domain, SQL, Surface or source-workspace boundaries. The [repository contract](../../README.md#development-and-release-contract) is the single specification for tool ownership, checks, caching and upgrade policy.

Node aligns deployment with the official SvelteKit adapter and its supported runtime lifecycle. Vite+ coordinates the selected Vite, Vitest and Oxc tools rather than adding a second task graph. Accept its coupled upgrades and explicit prerelease exception in exchange for integrated tooling; community adoption is promising, not long-term reliability proof. Independent tools plus Turbo remain a credible rejected alternative, not an obsolete stack. Deno adds unverified boundaries without a selected Cy requirement that justifies them. Crust's tooling does not dictate Cy choices; defects belong upstream, not in local dependency patches.

Retain SvelteKit 3 with its official adapter, Effect v4/native Drizzle and TS7 with the temporary TS6 Svelte compiler-API companion. The owner explicitly accepts the selected prerelease exceptions and the Oxc Svelte template-lint ceiling, with separate Svelte diagnostics and architecture gates. Preserve exact pins, frozen installs and weekly grouped upgrade review; published metadata is not a compatible version bundle.

Evaluate `@nubjs/runner` as the preferred API/CLI development source runner, not full Nub, a package manager, a Node downloader or a production runtime. Adoption is conditional on the [bounded Node/Vite+ verification task](https://github.com/chenxin-yan/cyanlabs/issues/32). Nix remains the development toolchain authority, Home Manager owns desktop enablement, and production artifacts run on ordinary Node. Do not silently fall back to tsx or a different runtime/toolchain if the candidate fails; return to the owner.

The [earlier Bun probe](../research/stack-compatibility.md) remains valid historical evidence. It does not certify this replacement: the follow-up must establish the new catalog/lockfile and runtime, SQL, browser, diagnostics, runner, identity and cache/artifact behavior before implementation relies on them. No production scaffold, install or new compatibility probe was performed for this decision.

Decision: [Reconsider runtime and development tooling: Bun, Deno or Node.js](https://github.com/chenxin-yan/cyanlabs/issues/31), owner-confirmed on 2026-09-24. [Technical and community research](../research/runtime-tooling-reconsideration.md) records the evidence and rejected options.
