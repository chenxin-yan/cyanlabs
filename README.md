# Cy

Cy is a single-user personal operating system built from composable Modules and Surfaces. This repository holds its architecture specification and the first part of the implementation; the [build order](#build-order) says what exists.

Cy was called OS until December 2026. Prototype branches, research briefs and closed issues keep the old name; `os`, `@os/*` and `X-OS-Request` there mean `cy`, `@cyanlabs/*` and `X-Cy-Request`.

The repository is `chenxin-yan/cyanlabs`. It was `chenxin-yan/os` and then, until 11 December 2026, `chenxin-yan/cy`; GitHub redirects links to both. The packages moved from `@cy/*` to `@cyanlabs/*` the same day, because the owner holds that npm scope and not `@cy`.

The naming rule: the full name is Cyanlabs and the short name is Cy. Use the full name where a name must be unique or owned: the repository, the package scope, a published name. Use the short name everywhere else: prose, the `cy` command, `CY_*` variables, the `~/.config/cy` folder, the `X-Cy-Request` header and the `cy-*` services.

- [Architecture map](https://github.com/chenxin-yan/cyanlabs/issues/1): remaining decisions and their dependencies.
- [Domain glossary](GLOSSARY.md): canonical language.
- [Architecture decisions](docs/adr/): accepted constraints and trade-offs.
- [Operating model](Productivity%20System%20-%20Working%20Draft.md): owner workflows, revised as decisions simplify them.

## Architecture and technology stack

To trace the [Foundation slice](https://github.com/chenxin-yan/cyanlabs/issues/40), start with [`cy status`](apps/cli/src/cli.ts). The CLI and API share the [HTTP contract](packages/api-client/src/contract.ts).

```text
cy status → typed client → GET /api/status → Node API
                                               ├─ Postgres: backup history
                                               └─ Filesystem: disk usage
```

The [status handler](apps/api/src/status.ts) reports the facts. The CLI decides whether to exit successfully. [Migration](#migration-tooling) and [backup](#postgres-backups) commands run separately, even when the API is stopped.

| Layer             | What owns it                                                                                                                                 | Details                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Application       | TypeScript, Effect Schema and HttpApi, Crust CLI                                                                                             | [Stack decision](docs/adr/0003-tech-stack.md)                                                          |
| Storage           | Postgres and Drizzle. Table declarations stay with their owner; `@cyanlabs/db` collects one migration history.                               | [Migration tooling](#migration-tooling)                                                                |
| Development       | Nix supplies tools, pnpm installs dependencies, Vite+ runs tasks.                                                                            | [Local setup](#working-in-the-repository)                                                              |
| Testing           | Vitest controls fixture lifetimes. [Shared helpers](packages/testing/src/) start Node and Postgres and initialize local restic repositories. | [Checks](#checks)                                                                                      |
| Hosting (planned) | The owner's dotfiles select the Cy release for the NixOS Pi. Caddy accepts Tailscale traffic. Alchemy manages Cloudflare DNS and R2.         | [Hosted deployment](#hosted-deployment) · [ADR-0023](docs/adr/0023-raspberry-pi-server-and-alchemy.md) |
| Web (planned)     | SvelteKit calls the same API as the CLI.                                                                                                     | [Build order](#build-order)                                                                            |

See [versions and runtime](#versions-and-runtime) for the files that pin the stack. CI verifies changes; merging does not deploy them.

## Working in the repository

Start at the repository root with Nix flakes enabled on `x86_64-linux` or `aarch64-darwin`. The [development shell](flake.nix) supplies Node, pnpm, nixfmt, Postgres and restic. Choose one way to enter it:

- **Explicit:** run `nix develop` in each terminal. CI uses `nix develop -c …` and never needs direnv.
- **Automatic:** install [direnv with its shell hook](https://direnv.net/docs/hook.html) and [nix-direnv](https://github.com/nix-community/nix-direnv). Review [`.envrc`](.envrc) and the flake, then run `direnv allow` once per checkout. Entering the directory loads the tools; leaving restores your environment. Review changes before reauthorizing `.envrc`. Flake changes can reload without another prompt. If nix-direnv falls back to a previous shell, use `nix develop` to diagnose the failure.

Neither option installs JavaScript dependencies or starts services. On first setup and after dependency changes, run:

```sh
pnpm install --frozen-lockfile
pnpm check        # fast static checks
pnpm test         # builds the applications and runs all tests
```

Open a pull request against `main`. Everyone, including admins, must wait for [CI passed](#checks) before squash-merging. The dependency gate reports itself as incomplete until the web slice adds the fixtures that need a web app.

Runtime tests create private Postgres clusters on temporary Unix sockets. No running database or container is needed.

To run the built server, set `CY_POSTGRES_SOCKET` to an absolute socket directory and `CY_STATE_DIR` to the absolute path of the state directory. The database is `cy`, the role is the OS user and authentication is by peer, without a password. Run `node apps/api/dist/migrate.mjs` before `PORT=3000 node apps/api/dist/main.mjs`. The API checks migration names and hashes before listening; it never migrates on startup.

For development, use the same settings with a disposable database. Run `pnpm --filter @cyanlabs/api exec vpx src/migrate.ts`, then `PORT=3000 pnpm --filter @cyanlabs/api dev`. In another terminal run `pnpm --filter @cyanlabs/cli dev status --server http://127.0.0.1:3000`. Source runs use the committed migration directory directly.

`cy status` reports the release, the schema verified at startup, live database availability, state disk use (rounded up as in `df`), the latest run and the age of the last successful backup. It exits 1 if no backup has succeeded, the last success is over 24 hours old, Postgres stops answering, usage exceeds 85% or disk use cannot be measured. With `--json`, the `UNHEALTHY` error includes the status in `details`. Backup timestamps use UTC with millisecond precision (`YYYY-MM-DDTHH:mm:ss.sssZ`).

`CY_RELEASE` names the release when the applications are built. Unset means `dev`; an explicitly empty value is invalid. Both builds embed it as a constant, so nothing in the environment changes what a built application reports.

### Configuration ownership

Validate each setting where it is needed, not in a global environment package. A CLI build does not need a database, and starting the API does not need backup credentials.

- **Build:** [Core](packages/core/src/index.ts) validates the directly referenced `process.env.CY_RELEASE` so both bundlers can replace it. Never embed secrets.
- **Server:** use Effect Config for runtime inputs. [Core’s server resources](packages/core/src/server.ts) own the socket, state directory and port. `PORT=0` lets the OS choose a free port, as it does in tests. Modules own their own settings.
- **CLI:** [Crust](apps/cli/src/cli.ts) resolves flags, environment variables and the user configuration file. Pass the resolved values to the operation.
- **Backup:** [the backup command](apps/api/src/backup.ts) reads restic settings when needed. Pass only required paths and settings to child processes; do not log their values.

### Postgres backups

The server commands need Postgres 18 tools and restic on `PATH`, not a running API. Set `CY_POSTGRES_SOCKET` as above, `RESTIC_REPOSITORY` to an initialized local repository (absolute path) or an `s3:` repository, and `RESTIC_PASSWORD_FILE` to the password file. For R2, also set `AWS_SHARED_CREDENTIALS_FILE` to the appropriate AWS-format credentials file (`[default]` profile). Pass only file paths, never keys or passwords. Tests use local repositories only.

Run `node apps/api/dist/backup.mjs` with one action:

- `backup`: stream a consistent `pg_dump` to restic. Before a migration use the release matching the current schema. The snapshot contains history up to the start of this run, not its own result.
- `weekly`: check repository integrity and read a random 5% of packs.
- `monthly`: restore into a disposable database and read its history, then drop it. This job needs `CREATEDB` and space for a second database. After a release change, take a new backup first: the monthly check refuses a previous release’s snapshot just like manual restore.
- `restore`: with the API and other writers stopped, use the restore-only credentials and an empty `cy` database. Run the exact release tagged on the latest Cy snapshot. The command downloads to a private temporary directory, loads in one transaction, then runs that release's forward migrations. If migration fails, the loaded database remains; fix forward or retry on a fresh empty target. Run the newer release's migration command separately to upgrade. Manual restore preserves the backed-up history.

The first three actions record success or failure in Postgres. If the database is unavailable or its schema does not match, the command refuses to start, reports the error and exits nonzero without writing history. Timers belong to the NixOS module.

Only the owner prunes, from a separate machine with the prune credential, never from the server. Review `restic forget --keep-within 2d --keep-daily 30 --keep-monthly 12 --dry-run` before replacing `--dry-run` with `--prune`. This keeps everything for two days, then daily copies for 30 days and monthly copies for 12 months, subject to R2's 30-day lock ([ADR-0017](docs/adr/0017-backup-and-recovery.md)).

## Planned repository layout

This tree is the agreed skeleton, not a claim that these packages or commands exist. Create files when implementing the relevant slice; do not scaffold empty packages in advance.

```text
apps/
  api/                  # @cyanlabs/api: HTTP host and server composition
  cli/                  # @cyanlabs/cli: remote commands and local Sync lifecycle
  web/                  # @cyanlabs/web: SvelteKit Surface, one slice per Module (ADR-0021)
packages/
  core/                 # @cyanlabs/core: domain-free shared mechanics
  tasks/                # @cyanlabs/tasks
  notes/                # @cyanlabs/notes
  calendar/             # @cyanlabs/calendar
  mail/                 # @cyanlabs/mail
  sync/                 # @cyanlabs/sync: hub and desktop replica implementation
  workflows/            # @cyanlabs/workflows: stateless cross-Module functions
  api-client/           # @cyanlabs/api-client: assembled HTTP contract and client
  testing/              # @cyanlabs/testing: runtime fixtures, test consumers only
  db/                   # @cyanlabs/db: migration tooling, never a runtime library
    drizzle.config.ts
    migrations/         # one committed SQL/snapshot history
lint/                   # @cyanlabs/lint: dependency gate and lint integration tests
test/                   # repository-wide dependency checks
infra/                  # @cyanlabs/infra: Alchemy cloud resources (ADR-0023); never imported by apps
nix/                    # CLI package, development shell, Home Manager module
                        # and the NixOS module the server imports (ADR-0023)
flake.nix
flake.lock
package.json            # private root; scripts and package-manager identity
pnpm-workspace.yaml     # workspace members and exact-version catalog
pnpm-lock.yaml
vite.config.ts          # root tooling and Vite Task configuration
vite.shared.ts          # shared test settings and build inputs
```

[pnpm-workspace.yaml](pnpm-workspace.yaml) defines workspace membership. Run `pnpm -r list --depth -1` to see the actual projects. Workspaces are private and ship under one Cy release identity, not independent package versions. CLI/API matching remains [ADR-0006](docs/adr/0006-agents-use-the-cli.md). Applications may not import another application's source; shared behavior belongs in the owning Module, Workflow or Core.

Internal packages export TypeScript source through explicit package exports. They do not invent a build script or declaration distribution solely to look like published libraries. Application builds consume those sources and produce release artifacts. The compatibility gate must prove that every selected consumer handles those exports; do not silently add a second source/compiled resolution model.

### Adding a package

- Declare each dependency where it is used. Use `workspace:*` for local packages and `catalog:` for external versions. Root tools belong at the root; package-specific build and test tools belong in that package's `devDependencies`. For the API, `dependencies` also defines which external packages the shipped Node code may import.
- [tsconfig.base.json](tsconfig.base.json) owns compiler options. [tsconfig.json](tsconfig.json) selects the repository's files. Add a local project extending the base only for a distinct consumer or target, as with the [CLI](apps/cli/tsconfig.json). [Vite+](https://viteplus.dev/guide/monorepo) uses ordinary imports instead: package configs opt into [shared settings](vite.shared.ts), and the [root config](vite.config.ts) owns lint and format policy.
- If a library needs independent publication, revisit [ADR-0008](docs/adr/0008-monorepo-contract.md) for that package first. Give it its own build and declaration output, explicit exports and a consumer test against the packed tarball. Don't make private packages build just to support that possibility.

## Module contract

Each Module keeps its interface and implementation together, separated by public entry points. No wildcard exports or root barrel that exposes server implementation.

| Entry                          | Responsibility                                                                             | Allowed callers                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `@cyanlabs/<module>`           | Effect service interface; typed operations and required services, no live implementation   | Other Modules, Workflows, server handlers, tests       |
| `@cyanlabs/<module>/contracts` | Effect Schema input/output models and public domain errors                                 | Any caller needing portable domain contracts           |
| `@cyanlabs/<module>/http`      | HttpApi description built from those contracts, no handlers                                | HTTP contract assembly and transport callers           |
| `@cyanlabs/<module>/server`    | Live implementation Layers and HTTP handler wiring; private adapters/Stores stay behind it | Server composition roots and that Module's tests       |
| `@cyanlabs/sync/replica`       | Local filesystem reconciliation and replica runtime                                        | The CLI's local Sync runtime entry and Sync tests only |

These are entry-point roles, not a requirement to create an empty file for unused capabilities. Schemas have one definition; HTTP, CLI and tests consume them instead of copying validators. Use `contracts.ts` for portable data and public errors, and `tables.ts` for private Drizzle table declarations. Do not expose database rows as public request/response models. Domain-specific failures belong to their Module; translate SQL/provider errors at its interface, preserving useful distinctions rather than collapsing them into a universal error.

Core's portable root owns genuinely shared non-domain types, including the single Ref type if cross-Module references are introduced. No Module requires structured Refs at v1; Notes uses path-based addresses under [ADR-0013](docs/adr/0013-notes-semantics.md). Server-only hosting, resource and configuration-loading mechanics live behind `@cyanlabs/core/server`; Core never imports a Module or the aggregate API contract. Modules own their configuration schemas. Configuration syntax/defaults remain the map's declarative-config decision.

An implementation Layer receives its dependencies. Package import must not read credentials, open connections, start watchers or launch jobs. Application entry points assemble Layers, supply configuration and resources, and own startup/shutdown scopes. The API root supplies shared server resources without giving one Module access to another's Store. Physical API/worker process placement remains the deployment decision; do not create speculative worker applications.

### HTTP and Workflow assembly

- `@cyanlabs/api-client/contract` assembles Module and Workflow HTTP descriptions. The package root exports the reusable typed client. Both are browser-safe; neither contains handlers, Stores or global mutable client state. Surfaces supply request-specific transport/configuration where required by SSR.
- Workflows are plain stateless functions over Module interfaces, not new domain authorities. Their portable contracts/HTTP descriptions follow the same split; implementations do not import Module `/server` entries.
- Web and ordinary CLI commands use HTTP, never Module implementation Layers. SvelteKit server loads are still Surface callers. Surface scope remains [ADR-0007](docs/adr/0007-headless-first-surfaces.md); [ADR-0014](docs/adr/0014-surface-runtime.md) specifies request admission, query/draft lifecycle, content isolation and measurement fixtures.
- The local replica uses Sync's own HTTP description, not `@cyanlabs/api-client`. Otherwise the aggregate client depending on Sync contracts would create a package cycle back from Sync to the aggregate client. Modules never depend on aggregate assembly, Workflows or applications.

### Reading Core and the API

Trace `cy status` in two passes. **At startup**, [main.ts](apps/api/src/main.ts) supplies [Core’s server resources](packages/core/src/server.ts), checks the full [migration history](apps/api/src/database.ts) and connects the handlers to the router before listening. **On each request**, [statusLive](apps/api/src/status.ts) reuses that verified schema version but reads current backup history and disk usage. If Postgres stops responding, the API can still report `databaseUp: false`. If startup verification fails, there is no listening API.

Use the change you want to make to find its owner:

- **Change the data crossing HTTP:** start with the owning package’s [contract](packages/core/src/contracts.ts). A valid response can report an unhealthy system. For a new operation, describe the [endpoint](packages/core/src/http.ts) alongside its contract. Register new groups in [the assembled API](packages/api-client/src/contract.ts); the [typed client](packages/api-client/src/index.ts) derives its methods from it.
- **Change how the answer is computed:** edit the handler or the Module it calls. Pass resources in rather than opening connections inside a request. Storage-only changes belong with the [table declaration](apps/api/src/tables.ts) and [migration workflow](#migration-tooling).
- **Change presentation or exit behavior:** edit the [CLI](apps/cli/src/cli.ts). Test the packaged command for output and exit codes; use the [API tests](apps/api/test/runtime/status.test.ts) for observable HTTP behavior.

Status describes Cy itself, so its contract lives in Core. A Tasks endpoint would belong to Tasks, not Core.

### Automated dependency gates

Keep the Module and workspace dependency graphs acyclic, including type-only edges. A stored Ref alone is not a reason to depend on another Module. Actual Module dependencies follow [ADR-0001](docs/adr/0001-module-boundaries.md), not a speculative fully connected graph.

Cross-workspace imports use canonical package names and allowed exported subpaths. Ban cross-package relative paths, aliases reaching another workspace's source, computed imports and CommonJS escape hatches. Literal lazy imports must obey the same entry-point rules as static imports and re-exports. Ordinary within-package relative imports remain fine.

Inside `apps/web`, each Module's screens are one slice ([ADR-0021](docs/adr/0021-one-web-app-with-module-slices.md)). A slice imports its own Module's contract, the shared shell and shared components, never another slice; cross-Module views such as Today sit outside the slices. The architecture check must reject a slice-to-slice import.

Enforce each rule at the simplest layer that can prove it. Prefer compiler checks, package exports and native lint rules over custom code. Test the forbidden case before adding a new check. Document the reason and any remaining judgment calls, not a manual checklist for what CI already enforces.

- [Oxlint](vite.config.ts) extends `@cloudflare/oxlint-config/vite-plus`. Native rules reject `require` and `createRequire` across the repository. [Lint fixtures](lint/test/runtime/) exercise the real configuration. Add a custom rule only for a source-level restriction the built-ins cannot express.
- [The architecture check](lint/src/architecture.ts) asks pnpm for workspaces, resolves imports in `src/` and follows them across files. For example, `contracts.ts` must not indirectly re-export its own `server.ts`. The [fixtures](lint/test/runtime/architecture.test.ts) cover aliases, relative paths, re-exports and type-only cycles. This does not yet prove that every dependency is declared locally or that every portable import is browser-safe.

Use Oxlint's import restrictions/cycle checks where supported, plus a small repository architecture check for workspace edges and prohibited access paths not covered by those rules. Rules must cover Svelte script imports as well as TypeScript. Package exports and tree-shaking alone are not a browser-safety proof. Acceptance fixtures must reject a web Store import, cross-Module implementation access, alias/relative-path bypasses and a type-only cycle; a production browser build must exclude server-only runtime dependencies. Do not label the gate complete if a selected tool silently skips a fixture.

## Migration tooling

`@cyanlabs/db` is a private tooling workspace, not a shared Store. Modules retain their relational declarations inside their private implementations. Its one Drizzle configuration selects those schema files explicitly and writes one history to `packages/db/migrations/`. This schema collection is the narrow tooling exception to cross-package private-source access, not permission for runtime SQL across Modules.

Run `pnpm --filter @cyanlabs/db generate` from the repository root. It passes the explicit config path to Drizzle Kit. `pnpm test` checks for pending changes with `generate --explain` without writing any files. Commit generated SQL and snapshots after review. Generation writes history and is not a normal application build. Deployment applies that history once as an explicit, uncached release step; neither API nor workers run competing startup migrations. Modules and Surfaces never import `@cyanlabs/db`. Destructive-change and recovery requirements remain [ADR-0003](docs/adr/0003-tech-stack.md).

## Desktop and infrastructure ownership

### CLI and Sync

The executable name is `cy`; these command meanings are agreed, not implemented:

| Command          | Meaning                                                                        |
| ---------------- | ------------------------------------------------------------------------------ |
| `cy sync run`    | Run the local replica in the foreground; service managers supervise this entry |
| `cy sync up`     | Start the already configured local service                                     |
| `cy sync down`   | Stop that service without deleting files or changing persistent enablement     |
| `cy sync status` | Expose service/connection state and pending/conflicted work, not merely a PID  |

`cy` ships its generated skills as files and has no command that links them into an agent's configuration; Home Manager owns those links.

Every command follows the conventions `cy status` set:

- Text for a person on standard output by default. With `--json`, standard output carries the result as one line of JSON and nothing else.
- A failure prints one line on standard error: `Error: …`, or with `--json` a JSON object whose `code` tells failures apart, such as `UNREACHABLE`.
- Exit status 0 on success, 1 on failure and 2 for a usage or configuration mistake.
- No command prompts. Missing input is a failure.
- A setting comes from its flag, then its environment variable, then `config.json` in `~/.config/cy` (or `$XDG_CONFIG_HOME/cy`). The server address is `--server`, `CY_SERVER` or `"server"`.

`up/down` means lifecycle, not upload/download: the replica reconciles both directions under hub authority. Only the local Sync runtime entry loads `@cyanlabs/sync/replica`; command parsing/presentation does not implement reconciliation. Local lifecycle commands are the explicit exception to the ordinary CLI's remote-only rule. CLI help and skill generation must not start a replica. Replica bookkeeping works offline and never requires direct access to hosted Postgres.

The desktop contract below is owner-approved in [Desktop distribution and Sync lifecycle](https://github.com/chenxin-yan/cyanlabs/issues/29), with rationale in [ADR-0015](docs/adr/0015-desktop-distribution-and-sync-lifecycle.md). It specifies requirements, not implemented or verified packaging/service behavior.

### Desktop distribution and configuration

Require Nix and Home Manager on every supported desktop: `x86_64-linux` with systemd (NixOS is primary) and `aarch64-darwin`. Other architectures, non-systemd Linux, non-Nix installers, system-wide/root Sync services and a custom supervisor are outside v1. The ordinary CLI may be installed without enabling a local replica.

Expose these planned flake outputs; consumers pin the Cy source and flake inputs rather than installing a floating release:

| Output                       | Contract                                                                                             |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| `packages.<system>.cy`       | CLI, matching generated skills and runtime closure for that target                                   |
| `apps.<system>.cy`           | Invoke the packaged CLI, not a development loader                                                    |
| `devShells.<system>.default` | The pinned development toolchain; not a packaging proof                                              |
| `homeManagerModules.default` | Reusable desktop installation, configuration and Sync service integration                            |
| `checks.<system>`            | Explicit packaging and Home Manager evaluation fixtures; lifecycle checks also need real supervisors |

Build with the same workspace catalog, frozen pnpm lockfile and application/skill scripts as other releases. The Nix package includes the pinned Node runtime, required production dependencies/native assets and generated skills under `share/cy/skills`; it runs outside the source checkout and dev shell, without pnpm or network downloads at runtime. Skills are generated with the CLI, not copied from a separate version. Linking skills into an agent's configuration is an explicit Home Manager/owner choice, never an automatic build side effect. Use locked Nixpkgs pnpm helpers, with separately hash-locked dependency fetching and network-isolated builds; establish exact helper options against the selected pins.

The Home Manager integration owns CLI installation/package selection, common non-secret settings and persistent Sync enablement. The service must use the same selected package as the installed CLI, not an independently versioned executable. Reuse one shared module in the owner's machine configuration and apply host-specific overrides there. Sharing a module does not distribute updates: each machine still pins and activates its generation explicitly.

Generate runtime configuration from those declared non-secret settings. Core loads it and Modules validate their own schemas; do not hand-maintain duplicate Nix versions of the domain schemas. The per-Module configuration language, field names and defaults remain the map's deferred declarative-config decision, not a second desktop-specific format. Runtime secret-file references are allowed; secret bytes are not: do not read them into Nix expressions, derivations, generated store files or committed configuration. Referenced secret files must be private to the user and provisioned separately. Atlas, pending work, conflicts and replica bookkeeping remain mutable user data outside the Nix store and outside Home Manager's generated-file ownership. Changing a root setting is not a migration or permission to initialize over existing work.

### Supervised lifecycle

Use a systemd user service on Linux and a Home Manager LaunchAgent in the graphical-login domain on macOS. Both run the packaged foreground `cy sync run` with explicit configuration and runtime paths, not an interactive shell profile. Do not change global Home Manager activation settings or the machine's lingering policy just to manage this service.

Follow the native user-manager lifecycle. On Linux, existing lingering may start the user manager at boot and keep it after logout; without it, follow the manager's normal session teardown. macOS's agent belongs to the graphical-login session, not a system daemon or background user domain. Screen locking is not logout. There is no guarantee of pre-login operation, execution during sleep or immediate synchronization on wake; reconnect and reconcile when execution and connectivity resume. Remote-only macOS sessions are not a promised agent startup path.

- `up` starts the already installed service; `down` stops/unloads it and waits for its termination. Already-running/stopped operations are idempotent. Neither command installs services, edits Nix, changes persistent enablement or deletes data. An absent service or unavailable user-manager session returns an actionable error, not a fallback daemon launch.
- On Linux, use native user-service start/stop. On macOS, `down` must unload/boot out the agent so KeepAlive cannot immediately respawn it; `up` bootstraps the installed agent. Verify the exact command behavior at the selected platform versions. Do not use persistent launchd disablement as temporary `down`.
- A later Home Manager activation or startup may restore declared enablement. Do not promise identical behavior for an unchanged stopped service across platforms or every same-generation activation. To keep Sync off, disable it declaratively and activate; leave Atlas and all replica state/pending/conflicted work intact.
- Activation installs/replaces service definitions through Home Manager's native integration. A changed package/configuration must reach the running service after a safe stop/start, not leave an old executable silently running. Report activation/service failure rather than claiming synchronization succeeded. A stopped temporary state is not a persistent configuration override.
- Tailscale is a separately enrolled host prerequisite, not something Sync logs into or provisions. No network-online startup gate: the replica can maintain local bookkeeping while disconnected. Network/API/Tailscale outages trigger bounded-backoff reconnects inside Sync, not repeated process exits. Configuration, permission, capacity and incompatible-state errors remain actionable and must not be treated as ordinary network outages.
- Supervisors throttle unexpected-crash restarts using their native policies; no unbounded tight crash loop or custom daemon manager. Linux uses the user journal; macOS captures service diagnostics in user-private logs with bounded retention. Do not log secret values or document contents. The desktop probe demonstrated these owner-accepted settings:
  - **Linux:** restart 5 s after a crash, give up after 5 failures in 300 s, 10 s stop deadline, exit 130 counted as success. `up` clears the failure counter first.
  - **Refusals** (bad settings, unenrolled root, lost or newer state, second writer) exit 78. Linux does not restart them, so a root missing at login stays down until the next `up`, activation or login.
  - **macOS:** launchd cannot give up. It retries crashes and refusals about every 10 s, one short log line each.
  - **macOS logs:** a private file under `~/Library/Logs/cy/`, bounded by a small periodic copy-and-truncate job (1 MiB by default). Lines written between the copy and the truncate can be lost.
- `status` reports lifecycle (including absent/stopped/failed), connectivity/version compatibility, pending work and conflicts separately. Include actionable errors and distinguish unavailable or stale observations from zero pending work. A PID, successful start, or last known completed scan is not evidence that Atlas is currently caught up. Preserve the shared JSON/noninteractive CLI contract.

### Local safety and release changes

Service-manager uniqueness is insufficient: every `sync run`, including foreground invocations, must acquire exclusive ownership before reconciling the same canonical Atlas root or replica bookkeeping. Path aliases and overlapping roots must not admit independent writers. A competing process fails clearly without killing the incumbent, stealing its lock or modifying its state. Lock recovery and root identity checks must follow the Sync safety prototype; a PID file alone is not a portable exclusivity proof. `down` controls the configured service, not an unrelated foreground process; stop that process through its own foreground lifecycle.

On interruption or service stop, stop admitting new work, finish or preserve recoverable local operations, close resources and release ownership only after writes have ceased. Graceful shutdown has a bounded supervisor deadline and must not wait for hub acceptance or network recovery. Forced termination after the deadline still requires safe recovery at next start; never claim it was a clean stop. [ADR-0004](docs/adr/0004-sync-semantics.md) governs missing roots/state, deletion inference and preservation; installation, configuration changes, restart and upgrades cannot bypass it. Initial enrollment is distinct from recovery and must not be silently repeated when state disappears.

One Cy release identity covers CLI/API/skills. The owner manually deploys the API and updates/activates each desktop's pinned package; no automatic updater or old-client compatibility window. Detect incompatible releases before remote domain operations. A disconnected or mismatched replica keeps local files editable and pending work preserved, pauses remote synchronization and reports why. Local lifecycle/status operations must remain usable without a matching reachable API.

Keep previous Nix generations/closures while package rollback is needed; garbage-collected artifacts are not guaranteed to be available offline. Home Manager rollback changes executable/configuration, not Atlas or local state. Check local-state compatibility before modification: an older executable refuses incompatible newer state without automatic downgrade, deletion or re-enrollment. Reinstall the compatible release to resume. Any future state migration must preserve pending/conflicted work under Sync's recovery contract; package rollback is not data recovery or a substitute for independent backups.

### Desktop verification boundary

[Task: verify Nix desktop packaging and supervised Sync lifecycle](https://github.com/chenxin-yan/cyanlabs/issues/35) ran this contract on real supervisors: systemd in NixOS test VMs and launchd in a throwaway macOS VM. Its [probe](https://github.com/chenxin-yan/cyanlabs/tree/probe/nix-desktop/prototypes/node-vite-nub) (branch `probe/nix-desktop`) holds the flake outputs, the Home Manager module, a thin `cy sync run` around the Sync prototype, and a requirement-by-requirement table. It is evidence, not production code.

Demonstrated on both platforms:

- the offline-fetched Nix package with matching skills, run outside the checkout, and rebuilt bit-for-bit;
- Home Manager install, up/down, same and changed generations, disablement, logout and login;
- API or network absent at start with later recovery and no restart;
- one writer per root (see [ADR-0004](docs/adr/0004-sync-semantics.md) for the strategy);
- stop and kill with pending work, update, rollback, and refusal of newer state.

Failures and limits the implementation must carry:

- **macOS reboot:** Sync refused to run after reboots because stored identities contain a device number, which macOS may change per boot. ADR-0004 now forbids device numbers in stored identity.
- **Stop during an upload** waits for the hub until the deadline kill. ADR-0004 now requires abortable submissions.
- **Stop while the hub is unreachable** needed an explicit process exit after cleanup, because Node's `fetch` keeps an aborted connection alive for 10 s ([undici#4405](https://github.com/nodejs/undici/issues/4405)). With it, a stop takes about 0.2 s.
- **macOS before 26:** `launchctl bootout` returns before the service has stopped. `cy sync down` therefore waits until launchd drops the service. Home Manager's own restart waits a fixed 1 s ([home-manager#10177](https://github.com/nix-community/home-manager/issues/10177)); a normal stop takes about 30 ms, so this is accepted unpatched.
- **macOS builds are unsandboxed** (the nix-darwin default). The sandboxed build fails in pnpm 12.9's launcher script; recheck when Nixpkgs ships pnpm 12.19 or later ([pnpm#17750](https://github.com/pnpm/pnpm/issues/17750)). Network-isolated builds are proven on Linux.
- **Linux-only evidence:** uploads, conflicts and "no remote mutation on a release mismatch", because the macOS VM cannot run the prototype hub.
- **Not tested:** Tailscale itself, network-interface loss on macOS, and garbage collection of old generations. Sleep and wake are manual checks with scripts in the probe.

### Hosted deployment

[ADR-0023](docs/adr/0023-raspberry-pi-server-and-alchemy.md) puts the server on the owner's Raspberry Pi 5 at home. The owner's dotfiles own that machine's NixOS configuration and import the NixOS module this repository exports; cloud resources are declared with Alchemy in the `infra/` workspace. [ADR-0018](docs/adr/0018-nixos-server-and-declarative-infrastructure.md) still governs the rest: NixOS, sops-nix for secrets and Tailscale-only ingress. Application code must not import infrastructure definitions or depend on provider-specific identifiers. This section is the deployment contract settled in [Deployment contract](https://github.com/chenxin-yan/cyanlabs/issues/22). Nothing here is provisioned or verified yet.

**Server layout**

| Unit     | Role                                                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cy-api` | Node API; also hosts the Sync hub and Mail/Calendar polling as scoped background work. No separate worker application                                             |
| `cy-web` | Added with the web slice. SvelteKit adapter-node SSR; calls `cy-api` over a local socket as an ordinary API caller ([ADR-0014](docs/adr/0014-surface-runtime.md)) |
| Caddy    | Listens only on the Tailscale interface; `/api/` goes to `cy-api`, everything else to `cy-web`; enforces ADR-0014's Host and forwarding-header rules              |
| Postgres | Local; services connect over its Unix socket with peer authentication, so there is no database password                                                           |
| Timers   | Backup every 6 hours, weekly sample check and monthly throwaway restore ([ADR-0017](docs/adr/0017-backup-and-recovery.md))                                        |

- Durable state is the Postgres data directory and Sync's stored contents under one Cy state directory. Everything else is rebuilt from the flake.
- Migrate, backup and restore are commands of the server release, not of the desktop `cy` CLI: they must run when the API is stopped or absent. `cy status` reports their results through the API.
- Certificates come from NixOS's ACME module, using DNS-01 through a Cloudflare token limited to DNS edits on the zone. Caddy uses those certificates rather than a custom Caddy build.
- The public DNS record for the chosen domain points at the server's Tailscale address. The Alchemy program sets it. The domain is already on Cloudflare; which name to use is still open.

**Deploys and migrations**

- A deploy is a dotfiles change: point the Cy flake input at a commit, push, and switch the Pi, which builds the system itself. The dotfiles' nightly upgrade also activates whatever is pushed. Brief restart downtime is accepted.
- Pending migrations run as a one-shot unit before `cy-api` starts:
  1. A fresh backup runs first.
  2. All pending migrations apply in one transaction.
  3. If they fail, nothing changes and `cy-api` stays down until the owner switches back to the previous generation or fixes forward. Activate a deploy that carries a migration by hand, not through the nightly upgrade.
  4. If they succeed and the new release then fails, fix forward or restore from that backup. An older release refuses a newer schema ([ADR-0003](docs/adr/0003-tech-stack.md)).
- `cy-api` and `cy-web` drain and exit 130 on SIGTERM (Effect's `runMain`, Kit's adapter), so their units set `SuccessExitStatus=130`. systemd runs them with plain Node, never through `vp run`.
- Versions move only when the owner moves them: the weekly dependency review below bumps this repository's pins, and the dotfiles' own lockfile pins the rest of the system.
- There is no automatic rollback. A bad deploy is recovered by switching to the previous NixOS generation over SSH, which is also open on the home network. Beyond that the way in is physical: a keyboard and screen on the Pi, or reinstalling and restoring from backup.

**Cloud resources and bootstrap**

- The Alchemy program in `infra/` declares:
  - the R2 backup bucket, its lock rules and scoped keys;
  - the DNS record.

  There is no cloud server, and the Tailscale policy stays with the owner's fleet. Its state is a local folder on the owner's Linux computer, covered by that computer's backups. Plan and apply are explicit uncached actions.

- Manual bootstrap, kept as a checklist:
  1. Create the Cloudflare and Google Cloud accounts.
  2. Mint the first API token Alchemy runs with.
  3. Add the secrets below to the dotfiles' sops file for the Pi, and create the 1Password recovery entries.
  4. Create the Google OAuth client (Google has no declarative API for it).
  5. Pin this public repository as a dotfiles input and enable the module on the Pi.
- The dotfiles' sops-nix holds the Google client secret, the R2 backup key, the restic password and the ACME DNS token. The module receives file paths. Google refresh tokens are runtime data protected per ADR-0009/0010, not deployment secrets.

**Google sign-in**

One Google Cloud project serves Calendar and Mail:

- External audience, published **In production** without verification under Google's personal-use exception (fewer than 100 users). The owner clicks through the "unverified app" warning. Testing mode is not used, because its refresh tokens expire after seven days.
- Scopes are exactly those in [ADR-0009](docs/adr/0009-google-calendar-client.md) and [ADR-0010](docs/adr/0010-google-mail-client.md).
- The callback is `https://<domain>/api/oauth/google/callback`. It works privately because the redirect happens in the owner's enrolled browser.
- School or work accounts whose admins block unverified apps show as unavailable.

**Storage**

- Growth limits are set once in configuration. The first two are host settings in the dotfiles; the third is Cy's own:
  - keep the last 5 NixOS system versions, with weekly garbage collection;
  - cap the system journal at 1 GB;
  - Mail's own 30-day cache and sweep ([ADR-0019](docs/adr/0019-mail-recent-window-cache.md)).
- The one rule: above 85% disk use, Today warns, `cy status` exits non-zero and Mail pauses downloads. Authoritative data is never deleted to make room. The Pi's drive is 1 TB, so this is a guard, not an expected event. The headroom protects Postgres from crashing on a full disk.

**Verification checklist**

The implementation must run these on the real server:

- **The Pi itself** ([ADR-0023](docs/adr/0023-raspberry-pi-server-and-alchemy.md)), before anything else:
  - `pg_test_fsync` and a pull-the-plug test under write load show the drive honours flushes and that Postgres recovers. Repeat with the Sync hub when it exists.
  - The Cy package builds for `aarch64-linux`.
- **Access:**
  - Enrolled desktop and phone open the domain over HTTPS with no Cy login.
  - An unenrolled device cannot connect, a scan of the home's public address finds no open port, and a scan from the home network finds only SSH.
  - ADR-0014's Host, Origin and request-header checks reject forged requests through the real Caddy ingress.
- **Certificates:** a forced renewal succeeds.
- **Deploys:**
  - Data survives a redeploy and a reboot.
  - Switching to the previous generation by hand brings the previous release back.
  - A failing migration leaves the schema and the previous release intact.
- **Google:**
  - Connecting a personal Google account works through the private callback.
  - Its refresh token still works after seven days.
  - Revoking access shows the account as unavailable.
- **Mail:**
  - The 30-day backfill, opening an older message and the daily sweep all behave as ADR-0019 says.
  - Filling the disk past 85% triggers the warning and the Mail pause.
- **Capacity:** record memory, CPU and disk use during a Mail backfill and a Sync enrollment, including the Sync cost measurement [ADR-0004](docs/adr/0004-sync-semantics.md) requires.
- **Backups and restore:**
  - Backups and their checks run per ADR-0017.
  - The restore drill uses a throwaway virtual machine on the owner's Linux computer: restore from R2, verify representative reads and writes and the new hub identity within the 24-hour target, then delete the machine.

## Development and release contract

### Versions and runtime

- Node 26 LTS ([ADR-0020](docs/adr/0020-node-26-vpx-and-dependency-exceptions.md)) is the application runtime; TypeScript 7 is the language/checker toolchain. Production API, CLI and the official Kit 3 adapter-node output run on ordinary Node, without a development loader.
- pnpm owns dependency installation. Its root workspace catalog is the source for exact JS dependency versions; internal dependencies use workspace resolution. Commit `pnpm-lock.yaml` and require frozen installation in CI. Nix pins the development toolchain through `flake.lock` (`nodejs_26`, `pnpm_12`). The root `packageManager` pins the same pnpm with its integrity hash; direct pnpm commands use the Nix pnpm and must agree with it (`pmOnFail: error`), while `vp run` tasks use the pnpm Vite+ provisions from that pin ([ADR-0020](docs/adr/0020-node-26-vpx-and-dependency-exceptions.md)). CI consumes these pins rather than maintaining another version list. Choose configuration against the selected pnpm major's documentation.
- Use project-local Vite+ for the coordinated Vite/Rolldown, Vitest, Oxlint/Oxfmt and Vite Task toolchain. Follow its documented core alias and Vitest alignment rules; do not independently upgrade bundled tools into an untested combination. Nix supplies Node and the pnpm for direct commands; do not add Vite+'s global environment manager or a second orchestrator.
- Vite+'s bundled `vpx` is the API/CLI development source runner ([ADR-0020](docs/adr/0020-node-26-vpx-and-dependency-exceptions.md)), replacing the earlier Nub candidate. The compatibility gate below must still prove source exports, source maps, watch/restart, cancellation and bounded loader propagation. It does not wrap every Vite/test/build command or run production artifacts.
- Maintain one compatible Effect version and runtime copy across integrations. Verify installed resolution and identity, including the selected test integrations and Vite+/Vitest; catalog equality or deduplication output alone is not proof. Effect needs one installed copy. If web tooling needs a TS6 companion, the Vite+ core and Vitest may have one copy per TypeScript context, but every process must load exactly one of each ([ADR-0020](docs/adr/0020-node-26-vpx-and-dependency-exceptions.md)). Do not override incompatible peer requirements to force a green install: no `peerDependencyRules` entry exists, and never use blanket `allowAny`. ADR-0020's narrow Vite alias exception was removed once the Vite+ core was versioned after Vite's major ([vite-plus#2806](https://github.com/voidzero-dev/vite-plus/issues/2806)).
- Prefer compatible stable releases. The only prerelease exception in application code is Drizzle's 1.0 release-candidate line, which holds the native Effect driver; pin tagged RCs, never snapshots. The `infra/` workspace alone may pin an Alchemy beta ([ADR-0023](docs/adr/0023-raspberry-pi-server-and-alchemy.md)). Effect's `http`, `http-api`, `sql` and `reactivity` modules are marked unstable, as is `ui`, so treat Effect minor upgrades as potentially breaking. Review dependency/toolchain upgrades weekly as a group and run affected gates before adoption. Exact pins and a lockfile are required. The verified bundle is this repository's catalog and lockfile, as checked by [CI](.github/workflows/ci.yml); it started from the stack probe's (see [Verification and remaining decisions](#verification-and-remaining-decisions)). No floating production upgrades or independently published workspace packages.

### Maintenance

Review updates in a PR. Run the [checks](#checks) with a frozen install after refreshing the affected pins. Never update dependencies on shell entry.

| What                           | When and how                                                                                                                                                                                                                                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Development tools              | Weekly, review `nix flake update nixpkgs` and the `flake.lock` diff. Check `node --version` and `pnpm --version` in a fresh `nix develop`. If pnpm changes, update `packageManager` (including integrity) and `engines.pnpm` together.                                                                           |
| JavaScript packages            | Weekly, inspect `pnpm -r outdated`. Update related pins together in the [catalog](pnpm-workspace.yaml), run `pnpm install` and review `pnpm-lock.yaml`. Keep the [version policies](#versions-and-runtime) and the 24-hour cooldown. Recheck prerelease exceptions.                                              |
| GitHub Actions                 | [Dependabot](.github/dependabot.yml) proposes action updates weekly after a seven-day cooldown. Review pinned revisions and zizmor. When changing CI jobs, check the repository's required status still matches `CI passed`.                                                                                     |
| Hosting and recovery (planned) | Follow [hosted deployment](#hosted-deployment) for dotfiles pins, manual migration deploys, certificates, credentials and restore drills. Review Alchemy when changing DNS or R2. Follow the [backup schedule and owner-only retention procedure](#postgres-backups); keep secret values out of this repository. |

#### Temporary TS6 companion

The web probe required a TS6 companion for compiler APIs and `svelte-check --tsgo --incremental` for TS7 checking. Before adding Web and weekly while a companion is needed, recheck [published Svelte tooling support](https://github.com/sveltejs/language-tools/issues/3063) and Kit/adapter compatibility. Drop the companion and obsolete aliases only after generation, stale-file cleanup, TS/Svelte/accessibility diagnostics and affected Node, browser and CLI checks pass. Update the catalog and lockfile together.

### Checks

[CI](.github/workflows/ci.yml) runs on pull requests and pushes to `main`. Both Linux jobs use the [pinned Nix shell and frozen install](.github/actions/setup/action.yml). The required `CI passed` check succeeds only if both jobs succeed. To reproduce them locally after setup:

- Static checks: `pnpm peers check`, `pnpm check`, `pnpm knip`, `pnpm check:types` and `pnpm check:effect --severity error`.
- Tests: `CY_RELEASE=$(git rev-parse HEAD) pnpm test`. CI uses the commit it checks out.

Changes under `.github/` also run [zizmor](.github/workflows/zizmor.yml). Review that result before merging; it is separate because the workflow skips unrelated changes. CI never deploys to the Pi. See [hosted deployment](#hosted-deployment).

Run `pnpm run` to list scripts. Checks are read-only; use `format:fix`, `lint:fix` or `check:fix` to write changes. The stock TypeScript and Oxlint binaries are unchanged. See the [Effect tooling trial](docs/research/effect-developer-guidance.md#diagnostics-trial-and-review).

| Check                   | Contract                                                                                                                                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format` / `format:fix` | Oxfmt for supported application/config/document formats; Svelte support explicitly enabled through its documented npm/Node path. Nix syntax uses a Nix formatter rather than pretending Oxfmt supports it |
| `lint`                  | Oxlint plus the repository dependency gate; no second general JS/TS linter                                                                                                                                |
| `knip`                  | Find unused files, exports and dependencies, plus unlisted dependencies. [Configuration](knip.jsonc) identifies process entry points and Nix tools. Stale configuration hints fail the check.             |
| `check`                 | Vite+ format, lint and type-aware checks, plus nixfmt and the workspace dependency gate                                                                                                                   |
| `check:effect`          | Standalone Effect diagnostics, including advisory warnings and suggestions                                                                                                                                |
| `check:types`           | Strict TypeScript checks; SvelteKit generation and `svelte-check` for web. Fail actionable compiler/type/accessibility diagnostics rather than hiding them                                                |
| `test`                  | All suites in their own packages. Build the API and CLI before the tests that exercise their artifacts.                                                                                                   |
| `build`                 | Release artifacts for applications and CLI skills; no artificial internal-package build                                                                                                                   |

Use a package filter to run one suite. Arguments after `test` go to Vitest, not the prerequisite builds:

```sh
pnpm --filter @cyanlabs/api test status
pnpm --filter @cyanlabs/cli test -t 'unreachable'
pnpm --filter @cyanlabs/cli build
```

`pnpm test` runs every workspace’s `test:task`, including the root dependency check. Each package with tests exposes `pnpm test` for its own suite. [Vite Task](docs/research/workspace-scripts.md) can reuse builds but runs every test suite uncached. Bare `vp test` skips build prerequisites. Share defaults in `vite.shared.ts` and declare package-specific dependencies in each `vite.config.ts`.

Oxlint does not provide full Svelte template lint coverage. The owner accepts compiler/type/accessibility diagnostics as the initial complement; no Svelte-specific ESLint pass is selected. These checks are not a substitute for accessible UI design or browser verification. Add component-level Vitest tests when meaningful behavior warrants them; do not duplicate whole suites merely to use both runners.

Keep tests outside `src/`. Packages using `packageTests` discover `*.test.ts` under `test/unit/` (portable behavior) and `test/runtime/` (processes, files, sockets and databases). The dependency gate checks Vitest’s conventional test filenames against that same discovery pattern and flags packages with tests but no `test` script. Create only the directories a suite needs. Use the matching Effect v4/Vitest helper for portable Module and Workflow behavior. Test built artifacts where packaging matters. Keep package-specific fixtures with the suite that owns them.

For shared process fixtures, declare `@cyanlabs/testing` as a workspace devDependency. Its [host, Postgres and restic helpers](packages/testing/src/) manage disposable resources, not application builds. The calling suite chooses the migration executable and owns cleanup. Production source must not import `@cyanlabs/testing` or files in `test/`, even through an alias or re-export. In the CLI suite, only request the file-scoped `apiUrl` fixture when a test needs the live server. It starts Postgres and creates a backup on first use, then stops the API before database cleanup.

When the web slice arrives, run Playwright against the production-built web and API. If a TS6 companion is still necessary, define web tasks in the root config until it can be removed, so `vp run` never loads a second Vite+ core.

### Vite Task graph and artifacts

Vite Task is the sole task orchestrator. Put task dependencies and cache policy in the documented Vite configuration, with explicit recursive/parallel execution where needed. Order consumers after generated artifacts: web checks need SvelteKit-generated types and browser checks need built applications. Internal workspaces remain source-only; no empty build scripts or copied Turbo source-transit convention.

Use Vite Task's automatic file tracking, adding explicit inputs/outputs where the command's behavior requires them. Account for transitive source, root configuration, manifests, lockfile and toolchain/release identity. Explicitly configure output-affecting environment inputs outside supported cooperative reporting; automatic file observation is not universal environment tracking. Do not treat passthrough secrets as fingerprinted inputs. Verify source/environment changes invalidate downstream results and cache hits restore promised artifacts; non-emitting checks produce no file artifacts.

Release artifacts, as proven by the [stack probe](https://github.com/chenxin-yan/cyanlabs/issues/32):

| Application | Build                                                                                          | Output                                                                                  | Release copy                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| API         | `vp pack` (bundled tsdown); workspace packages inlined, npm dependencies external              | `apps/api/dist/`                                                                        | `pnpm deploy --prod` into a directory outside the repo; plain `node dist/main.mjs` |
| Web         | `vp build` with Kit's adapter-node                                                             | `apps/web/build/` and `.svelte-kit/output/`                                             | plain `node build`                                                                 |
| CLI         | `crust build` (`runtime: node`, `artifact: package`), using the Bun embedded in `@crustjs/cli` | `apps/cli/.crust/`; the release package is `.crust/root`, including generated `skills/` | run with plain Node outside the dependency tree                                    |

No Bun is in the toolchain; Nix derivations must patch Crust's embedded Bun and call `vp build`/`vp pack` directly, because `vp run` provisions pnpm over the network. Command metadata, authored skill additions and release version are generation inputs; generated skills are not committed. Installing/linking skills is a separate side effect, never a cached build action.

Keep dev/watch tasks persistent and uncached. Migration generation/application, infrastructure plan/apply/destroy, service/skill installation and external-state tests are uncached. Only deterministic tests with described inputs are cacheable. Never put credentials, Atlas content, provider mail or infrastructure state in build artifacts/caches.

## Build order

Decided in [Build order: first slice and Module sequence](https://github.com/chenxin-yan/cyanlabs/issues/39). Each slice goes through `/to-spec`, `/to-tickets` and `/implement`. One slice at a time: a slice is finished when its checks pass, it is deployed to the server and the owner has used it. Only then does the next one start.

| #   | Slice                                                                                                                                                                                                                                                      | Finished when                                                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 0   | **Foundation.** Refresh every pinned version and rerun the stack checks, removing exceptions that no longer apply. Repository, gates, Core, API host, CLI, the Pi's three checks, NixOS on the Pi, deploys, cloud resources, backups and one restore drill | The API answers over Tailscale and a restore works                                                         |
| 1   | **Tasks**, API and CLI                                                                                                                                                                                                                                     | The owner and agents manage tasks from the terminal                                                        |
| 2   | **Calendar**, API and CLI, with Google sign-in                                                                                                                                                                                                             | Events are read and edited from the terminal                                                               |
| 3   | **Sync**: hub, desktop replica, Home Manager module, conflicts                                                                                                                                                                                             | A test folder syncs between machines; the real Atlas only after ADR-0004's enrollment and reset tests pass |
| 4   | **Notes**, API and CLI                                                                                                                                                                                                                                     | Notes are read, searched, edited and moved from the terminal                                               |
| 5   | **Mail**, API and CLI                                                                                                                                                                                                                                      | Mail is read and sent from the terminal                                                                    |
| 6   | **Web.** Re-check the web framework first ([ADR-0021](docs/adr/0021-one-web-app-with-module-slices.md)), then the shell, Today, the live stream ([ADR-0024](docs/adr/0024-live-views-through-change-hints.md)) and each Module's screens                   | Daily use on desktop and phone                                                                             |

- Every Module's API and CLI come before any web screen. The owner chose this over starting the web after Calendar; nothing is usable on a phone until slice 6, and the web framework decision stays open until then.
- Tasks and Calendar come before Sync: the easiest Module proves the whole stack first.
- Each Module announces its changes from its first slice (ADR-0024).
- [Prototype: Mail rendering and rich-text draft fidelity](https://github.com/chenxin-yan/cyanlabs/issues/30) must close before the Mail screens in slice 6.
- Slice 0 needs the owner's Cloudflare and Tailscale accounts and the domain name; slice 2 needs the Google Cloud project.
- Migration of existing data, phone share-sheet capture and configuration schemas are outside this sequence.

## Verification and remaining decisions

This remains a planning contract, not a production scaffold. [ADR-0012](docs/adr/0012-runtime-and-development-tooling.md) records the owner-approved tooling reconsideration. The [earlier Bun baseline](docs/research/stack-compatibility.md) preserves valid historical evidence, not a compatible catalog for this Node/pnpm/Vite+ selection. Production packages, Nix derivations and deployment/service lifecycles remain unimplemented. [Current tooling research](docs/research/runtime-tooling-reconsideration.md) records technical and community evidence; [earlier tooling research](docs/research/monorepo-tooling.md) is historical.

- [Verify the Node and Vite+ stack](https://github.com/chenxin-yan/cyanlabs/issues/32) is complete, and [Refresh pins and rerun the stack checks](https://github.com/chenxin-yan/cyanlabs/issues/41) brought every pin up to date on 6 Dec 2026. The [probe](https://github.com/chenxin-yan/cyanlabs/tree/probe/node-vite-nub/prototypes/node-vite-nub) holds the authoritative catalog (`pnpm-workspace.yaml`) and lockfile, and its `verify.sh` passes every gate from a fresh clone.
  - The verified versions are the probe's catalog and `flake.lock`; its [results](https://github.com/chenxin-yan/cyanlabs/blob/probe/node-vite-nub/prototypes/node-vite-nub/evidence/RESULTS.md) list each pin before and after the refresh. pnpm and Playwright follow what Nixpkgs ships, not the newest npm release. The repository has since moved the Crust packages to 0.8, which the probe never ran.
  - Accepted upstream limit: one svelte-check `--tsgo` false negative, a missing `.svelte` import ([#3187](https://github.com/sveltejs/language-tools/issues/3187)), with a tripwire that fails when it is fixed. A non-gating trial shows `--tsgo-experimental-api` catches it; selecting that experimental mode is a later owner decision.
  - Fixed upstream since the first verification: the second `--tsgo` false negative ([#3142](https://github.com/sveltejs/language-tools/issues/3142)) and Kit tasks fingerprinting the whole environment ([vite-task#505](https://github.com/voidzero-dev/vite-task/issues/505)). A task receives only the environment variables declared for it.
  - A Crust 0.7 CLI handles SIGINT and SIGTERM itself: it runs its cleanup and then dies by that signal, where Crust 0.5 exited with code 130. Re-check the Sync unit's exit handling against this in slice 3.
- [Deployment contract](https://github.com/chenxin-yan/cyanlabs/issues/22) is settled in [Hosted deployment](#hosted-deployment). Its verification checklist runs during implementation, not planning.
- [Desktop distribution and Sync lifecycle](https://github.com/chenxin-yan/cyanlabs/issues/29) settles the Nix/Home Manager-only desktop contract above. [Verify Nix desktop packaging and supervised Sync lifecycle](https://github.com/chenxin-yan/cyanlabs/issues/35) supplied the build and real-supervisor evidence recorded under Desktop verification boundary.
- Declarative configuration schemas remain with the architecture map and are deferred until Modules exist to configure. The build sequence is [Build order](#build-order) above.

Decisions: [Monorepo layout and per-package contract](https://github.com/chenxin-yan/cyanlabs/issues/16), recorded in [ADR-0008](docs/adr/0008-monorepo-contract.md), with runtime/tooling superseded by [Reconsider runtime and development tooling](https://github.com/chenxin-yan/cyanlabs/issues/31) and [ADR-0012](docs/adr/0012-runtime-and-development-tooling.md).
