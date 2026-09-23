# OS

A single-user personal OS built from composable Modules and Surfaces. This repository currently contains its architecture specification, not an implemented application.

- [Architecture map](https://github.com/chenxin-yan/os/issues/1): remaining decisions and their dependencies.
- [Domain glossary](CONTEXT.md): canonical language.
- [Architecture decisions](docs/adr/): accepted constraints and trade-offs.
- [Operating model](Productivity%20System%20-%20Working%20Draft.md): owner workflows, revised as decisions simplify them.

## Planned repository layout

This tree is the agreed skeleton, not a claim that these packages or commands exist. Create files when implementing the relevant slice; do not scaffold empty packages in advance.

```text
apps/
  api/                  # @os/api: HTTP host and server composition
  cli/                  # @os/cli: remote commands and local Sync lifecycle
  web/                  # @os/web: SvelteKit Surface
packages/
  core/                 # @os/core: domain-free shared mechanics
  tasks/                # @os/tasks
  notes/                # @os/notes
  projects/             # @os/projects
  calendar/             # @os/calendar
  mail/                 # @os/mail
  sync/                 # @os/sync: hub and desktop replica implementation
  workflows/            # @os/workflows: stateless cross-Module functions
  api-client/           # @os/api-client: assembled HTTP contract and client
  db/                   # @os/db: migration tooling, never a runtime library
    drizzle.config.ts
    migrations/         # one committed SQL/snapshot history
infra/                  # @os/infra: Alchemy infrastructure workspace
nix/                    # CLI package, development shell, Home Manager module
flake.nix
flake.lock
package.json            # private root; workspaces and exact-version catalog
bun.lock
turbo.json
```

Bun workspaces cover `apps/*`, `packages/*` and `infra`. Workspaces are private and ship under one OS release identity, not independent package versions. CLI/API matching remains [ADR-0006](docs/adr/0006-agents-use-the-cli.md). Applications may not import another application's source; shared behavior belongs in the owning Module, Workflow or Core.

Internal packages export TypeScript source through explicit package exports. They do not invent a build script or declaration distribution solely to look like published libraries. Application builds consume those sources and produce release artifacts. The compatibility gate must prove that every selected consumer handles those exports; do not silently add a second source/compiled resolution model.

## Module contract

Each Module keeps its interface and implementation together, separated by public entry points. No wildcard exports or root barrel that exposes server implementation.

| Entry                    | Responsibility                                                                             | Allowed callers                                        |
| ------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `@os/<module>`           | Effect service interface; typed operations and required services, no live implementation   | Other Modules, Workflows, server handlers, tests       |
| `@os/<module>/contracts` | Effect Schema input/output models and public domain errors                                 | Any caller needing portable domain contracts           |
| `@os/<module>/http`      | HttpApi description built from those contracts, no handlers                                | HTTP contract assembly and transport callers           |
| `@os/<module>/server`    | Live implementation Layers and HTTP handler wiring; private adapters/Stores stay behind it | Server composition roots and that Module's tests       |
| `@os/sync/replica`       | Local filesystem reconciliation and replica runtime                                        | The CLI's local Sync runtime entry and Sync tests only |

These are entry-point roles, not a requirement to create an empty file for unused capabilities. Schemas have one definition; HTTP, CLI and tests consume them instead of copying validators. Persistence declarations are not public request/response models. Domain-specific failures belong to their Module; translate SQL/provider errors at its interface, preserving useful distinctions rather than collapsing them into a universal error.

Core's portable root owns Ref and genuinely shared non-domain types. Server-only hosting, resource and configuration-loading mechanics live behind `@os/core/server`; Core never imports a Module or the aggregate API contract. Modules own their configuration schemas. Configuration syntax/defaults remain the map's declarative-config decision.

An implementation Layer receives its dependencies. Package import must not read credentials, open connections, start watchers or launch jobs. Application entry points assemble Layers, supply configuration and resources, and own startup/shutdown scopes. The API root supplies shared server resources without giving one Module access to another's Store. Physical API/worker process placement remains the deployment decision; do not create speculative worker applications.

### HTTP and Workflow assembly

- `@os/api-client/contract` assembles Module and Workflow HTTP descriptions. The package root exports the reusable typed client. Both are browser-safe; neither contains handlers, Stores or global mutable client state. Surfaces supply request-specific transport/configuration where required by SSR.
- Workflows are plain stateless functions over Module interfaces, not new domain authorities. Their portable contracts/HTTP descriptions follow the same split; implementations do not import Module `/server` entries.
- Web and ordinary CLI commands use HTTP, never Module implementation Layers. SvelteKit server loads are still Surface callers. Query, retry and uncertain-outcome behavior remains [ADR-0007](docs/adr/0007-headless-first-surfaces.md) and its runtime-contract follow-up.
- The local replica uses Sync's own HTTP description, not `@os/api-client`. Otherwise the aggregate client depending on Sync contracts would create a package cycle back from Sync to the aggregate client. Modules never depend on aggregate assembly, Workflows or applications.

### Automated dependency gates

Keep the Module and workspace dependency graphs acyclic, including type-only edges. A stored Ref alone is not a reason to depend on another Module. Actual Module dependencies follow [ADR-0001](docs/adr/0001-module-boundaries.md), not a speculative fully connected graph.

Cross-workspace imports use canonical package names and allowed exported subpaths. Ban cross-package relative paths, aliases reaching another workspace's source, computed imports and CommonJS escape hatches. Literal lazy imports must obey the same entry-point rules as static imports and re-exports. Ordinary within-package relative imports remain fine.

Use Oxlint's import restrictions/cycle checks where supported, plus a small repository architecture check for workspace edges and prohibited access paths not covered by those rules. Rules must cover Svelte script imports as well as TypeScript. Package exports and tree-shaking alone are not a browser-safety proof. Acceptance fixtures must reject a web Store import, cross-Module implementation access, alias/relative-path bypasses and a type-only cycle; a production browser build must exclude server-only runtime dependencies. Do not label the gate complete if a selected tool silently skips a fixture.

## Migration tooling

`@os/db` is a private tooling workspace, not a shared Store. Modules retain their relational declarations inside their private implementations. Its one Drizzle configuration selects those schema files explicitly and writes one history to `packages/db/migrations/`. This schema collection is the narrow tooling exception to cross-package private-source access, not permission for runtime SQL across Modules.

Invoke migration tooling from the repository root with an explicit config path; verify path anchoring against the selected Drizzle version. Commit generated SQL and snapshots after review. Generation writes history and is not a normal application build. Deployment applies that history once as an explicit, uncached release step; neither API nor workers run competing startup migrations. Modules and Surfaces never import `@os/db`. Destructive-change and recovery requirements remain [ADR-0003](docs/adr/0003-tech-stack.md).

## Desktop and infrastructure ownership

### CLI and Sync

The executable name is provisionally `os`; these command meanings are agreed, not implemented:

| Command          | Meaning                                                                        |
| ---------------- | ------------------------------------------------------------------------------ |
| `os sync run`    | Run the local replica in the foreground; service managers supervise this entry |
| `os sync up`     | Start the already configured local service                                     |
| `os sync down`   | Stop that service without deleting files or changing persistent enablement     |
| `os sync status` | Expose service/connection state and pending/conflicted work, not merely a PID  |

`up/down` means lifecycle, not upload/download: the replica reconciles both directions under hub authority. Only the local Sync runtime entry loads `@os/sync/replica`; command parsing/presentation does not implement reconciliation. Local lifecycle commands are the explicit exception to the ordinary CLI's remote-only rule. CLI help and skill generation must not start a replica. Replica bookkeeping works offline and never requires direct access to hosted Postgres.

Use existing OS service managers, not a custom daemon supervisor. The primary integration is Home Manager on NixOS; macOS/non-Nix lifecycle and installation details belong to the desktop distribution decision. Do not silently infer that a successful service start means Atlas has finished syncing.

### Nix and Alchemy

Nix provides a CLI package, a reproducible development shell and a Home Manager integration. Home Manager owns user-specific configuration and persistent service enablement. CLI start/stop commands only change current running state; subsequent declarative activation/startup can restore the configured state. Behavior around absent services, duplicate foreground instances, login/logout and upgrades must be specified by the desktop lifecycle decision.

Nix configuration must not embed secrets in derivations, generated store files or committed expressions. Pass runtime secret-file references instead; configuration schemas and delivery details remain with their owning decisions. Nix packaging should invoke the same application build scripts, not maintain a second implementation of the build.

Alchemy lives in `infra/` and owns hosted provisioning. Application code must not import infrastructure resources or depend on provider-specific identifiers. Nix desktop/dev tooling does not become a second hosted infrastructure authority. Alchemy's release/Effect compatibility, Railway provider coverage, state location, credentials and private networking must be verified in the existing stack/deployment decisions. No Railway support or alternative-host migration is assumed from choosing Alchemy.

## Development and release contract

### Versions and runtime

- Bun and TypeScript remain the application runtime/language. Pin Node in the development shell for tools requiring it; this does not authorize Node-hosted OS application processes.
- The root Bun catalog is the source for exact JS dependency versions; workspace dependencies reference that catalog. Internal dependencies use workspace resolution. Commit `bun.lock`, require its presence and use frozen installation in CI. Nix pins the toolchain and its inputs through `flake.lock`; do not separately hard-code divergent Bun/Node versions in CI.
- Maintain one compatible Effect version and runtime copy across integrations. Verify installed resolution and identity, including the selected Alchemy/test integrations; catalog equality or deduplication output alone is not proof. Do not override incompatible peer requirements to force a green install.
- Review dependency/toolchain upgrades together and run affected gates before adoption. No floating production upgrades or independently published workspace packages.

### Checks

| Check                     | Contract                                                                                                                                                                                                  |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format:check` / `format` | Oxfmt for supported application/config/document formats; Svelte support explicitly enabled through its documented npm/Node path. Nix syntax uses a Nix formatter rather than pretending Oxfmt supports it |
| `lint`                    | Oxlint plus the repository dependency gate; no second general JS/TS linter                                                                                                                                |
| `typecheck`               | Strict TypeScript checks; SvelteKit generation and `svelte-check` for web. Fail actionable compiler/type/accessibility diagnostics rather than hiding them                                                |
| `test`                    | Matching Effect v4/Vitest helper for portable Module/Workflow behavior; test through interfaces, not private Store details                                                                                |
| `test:runtime`            | Bun checks for actual runtime integrations, filesystem behavior, resources/cancellation and disposable Postgres where relevant                                                                            |
| `test:web`                | Playwright against the production-built web/API running on Bun; SSR/hydration and meaningful browser behavior                                                                                             |
| `build`                   | Release artifacts for applications and CLI skills; no artificial internal-package build                                                                                                                   |

Oxlint does not provide full Svelte template lint coverage. The owner accepts compiler/type/accessibility diagnostics as the initial complement; no Svelte-specific ESLint pass is selected. These checks are not a substitute for accessible UI design or browser verification. Add component-level Vitest tests when meaningful behavior warrants them; do not duplicate whole suites merely to use both runners.

Packages own their test commands so Bun's test discovery does not accidentally execute Vitest/Playwright suites. Runtime integration checks remain necessary even when Node-hosted portable Effect tests pass. Exact versions and runner interoperability have not yet been tested.

### Turbo graph and artifacts

Use a scriptless source-transit task with recursive dependency edges to include transitive workspace source changes in cached build/typecheck/test hashes. Add real ordering edges wherever a task consumes generated artifacts; for example web checks need SvelteKit-generated types and browser checks need built applications. Do not replace source tracking with empty build scripts.

Preserve default package inputs. Include relevant root configuration, manifests, lockfiles, toolchain/release identity and any output-affecting environment values. Keep strict environment handling; passthrough variables are not hashed inputs. Declare real artifact directories explicitly; non-emitting checks have no file outputs. Verify a dependency-source edit invalidates downstream results and a cache hit restores the promised artifacts.

Application release output belongs under each application's `dist/`, except SvelteKit's generated/adapter output, whose exact configured directories must be listed. The CLI build generates a dedicated `skills` directory with Crust tooling and includes it in the release artifact. Use the documented `.crust/artifacts/skills` build location and declare it alongside `dist/` in the CLI's outputs. Command metadata, authored skill additions and release version are generation inputs; generated skills are not committed. Installing/linking skills is a separate side effect, never a cached build action.

Keep dev/watch tasks persistent and uncached. Migration generation/application, infrastructure plan/apply/destroy, service/skill installation and external-state tests are uncached. Only deterministic tests with described inputs are cacheable. Never put credentials, Atlas content, provider mail or infrastructure state in build artifacts/caches.

## Verification and remaining decisions

This is a planning contract. No production package, toolchain installation, Nix derivation, test suite, dependency gate or cache behavior was implemented or exercised to establish it. [Tooling research](docs/research/monorepo-tooling.md) distinguishes documented capabilities from version/runtime evidence.

- [Stack verification](https://github.com/chenxin-yan/os/issues/23) must establish the exact reproducible versions and exercise the selected contracts, tooling and runner split before implementation relies on them.
- [Deployment contract](https://github.com/chenxin-yan/os/issues/22) owns Alchemy/Railway feasibility, state/credentials, process layout, private ingress and portable hosted artifacts.
- [Desktop distribution and Sync lifecycle](https://github.com/chenxin-yan/os/issues/29) owns Nix packaging, Home Manager options, service installation/startup and macOS/non-Nix behavior.
- Module operation details, declarative configuration schemas and the final Module build sequence remain with the architecture map. Headless domain capability must precede web implementation; Sync precedes Notes. This layout does not invent the remaining sequence.

Decision: [Monorepo layout and per-package contract](https://github.com/chenxin-yan/os/issues/16), recorded with the rationale in [ADR-0008](docs/adr/0008-monorepo-contract.md).
