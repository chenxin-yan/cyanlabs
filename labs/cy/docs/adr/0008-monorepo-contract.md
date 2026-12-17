---
status: accepted
---

# Private source workspaces with explicit portable and runtime entry points

Keep one private pnpm workspace per Module, orchestrated by Vite Task, with its contracts, Effect interface and implementation together but exposed through separate entry points. Applications compose implementations; Surfaces consume the browser-safe HTTP contract/client in `@cyanlabs/cy-api-client`. The [Cy contract](../../README.md) is the single specification for paths, imports, tooling, artifacts and verification requirements.

The owner chose locality over separate contract/implementation packages, accepting mandatory dependency checks to prevent server implementation from leaking through a convenient barrel or source-path shortcut. Internal packages export TypeScript source; only application artifacts require builds. All Cy workspaces ship as one Cy release, with no independent publishing or compatibility matrix.

`@cyanlabs/cy-db` is a tooling-only workspace collecting Module-owned schema declarations into one reviewed migration history. Putting it under `packages/` makes its scripts and dependencies ordinary workspace members; it does not centralize domain schema ownership or grant Surfaces access to Stores.

The CLI also hosts the desktop replica through the narrow `@cyanlabs/cy-sync/replica` entry. This is an explicit exception to the CLI's ordinary HTTP-caller role, not permission for other commands to load server Layers. Replica transport uses Sync's own HTTP contract to avoid a cycle through the aggregate client. Existing OS service managers supervise the foreground command rather than introducing a custom daemon supervisor.

Home Manager owns declarative desktop installation/configuration and persistent enablement; CLI lifecycle commands change running state only. Nix supplies desktop packaging and the development shell. [ADR-0018](0018-nixos-server-and-declarative-infrastructure.md) replaces Alchemy and Railway: the NixOS server configuration and OpenTofu (terranix) cloud resources live in Nix outside application packages. [ADR-0023](0023-raspberry-pi-server-and-alchemy.md) later moves the cloud resources to an Alchemy `infra/` workspace, which applications never import.

Project-local Vite+ supplies Oxlint/Oxfmt and Vitest, with separate Svelte compiler/type diagnostics and architecture gates and no second general linter. Effect v4/Vitest covers portable behavior and Node-hosted runtime integrations; Playwright covers the actual web app. Node LTS hosts both applications and development tooling. The owner accepts the documented Svelte template-lint ceiling; this does not waive accessibility requirements.

[Monorepo layout and per-package contract](https://github.com/chenxin-yan/cyanlabs/issues/16) records the owner-confirmed layout decision. [ADR-0012](0012-runtime-and-development-tooling.md) supersedes its Bun/Turborepo selection, not the workspace or domain boundaries. This is documentation only. Exact versions, installed dependency identity, runtime compatibility, Nix packaging and infrastructure behavior are not verified by the selection; the README links their follow-up decisions.
