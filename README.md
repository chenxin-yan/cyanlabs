# Cyanlabs

Cyanlabs is a public software factory. Each product lives in `labs/<name>/` and can stay here indefinitely or graduate to its own repository. Labs share development tools, not application code or release schedules.

- [Cy](labs/cy/README.md) is a personal productivity system. Its CLI, API, packages, architecture and operating instructions live in `labs/cy/`.
- The root owns [workspace discovery and dependency versions](pnpm-workspace.yaml), the JS lockfile, [development shells](flake.nix), [Vite+ checks](vite.config.ts) and [CI](.github/workflows/ci.yml).

## Work on one lab

Follow the lab’s README for its native toolchain. For a JavaScript lab, start at the repository root on Linux (x86-64) or macOS (Apple Silicon) with Nix flakes enabled:

```sh
nix develop
pnpm -r list --depth -1
pnpm --filter cyanlabs --filter '@cy/cli...' install --frozen-lockfile
pnpm --filter @cy/cli build
```

The default shell provides Node 26, pnpm 12 and nixfmt. Optionally review [`.envrc`](.envrc) and the flake, then run `direnv allow` with direnv and nix-direnv installed. Neither method starts services.

This example installs the root tools (`cyanlabs`), the Cy CLI and its dependencies (`...`), then builds only the CLI. Substitute your package name and script to work on another lab. To work on Cy with PostgreSQL and restic, use [Cy’s shell and test commands](labs/cy/README.md#working-in-the-repository).

## Add a lab

1. Start in `labs/<name>/` with the upstream layout for your stack. Document its commands and native prerequisites there. Keep non-JS tooling such as a Cargo workspace and lockfile inside the lab. Keep secrets and private data out of this public repository.
2. Only JS labs need a `package.json`. Use `<lab>` for the private root and `@<lab>/<part>` for private packages (for example, `cy` and `@cy/core`). Reserve `@cyanlabs/*` for packages published to npm.
3. For JS workspaces, set `"private": true` on internal packages. Use `catalog:` for external dependencies and `workspace:*` for internal ones. pnpm discovers lab roots and their `apps/*` and `packages/*` directories. Run `pnpm install` from the root and commit the updated lockfile.
4. Keep lab-specific checks in the lab. To participate in the root Vite Task runs, define `build:task` or `test:task` in the package’s `vite.config.ts`. Wire in framework-specific type checks separately when the root TypeScript configuration does not apply.

## Repository checks

For the JavaScript workspace, run `pnpm install --frozen-lockfile`, then `pnpm peers check`, `pnpm check`, `pnpm knip` and `pnpm check:types` from the root. The root runs shared checks and discovers lab checks through Vite Task (`lint:task`, `check:types:task`). Keep product rules in the lab, including any [Knip workspace settings](knip.ts). `pnpm build` and `pnpm test` run participating packages’ tasks. The JavaScript test suite currently needs Cy’s native tools:

```sh
nix develop .#cy -c pnpm test
```

## CI and releases

[CI](.github/workflows/ci.yml) always runs [change detection](.github/affected.sh) and the required **CI passed** gate. Everything else depends on the diff:

- Code or workflow changes select the owning lab. A move selects both labs. Native-only code changes run no pnpm jobs.
- JS lab changes also run Knip across the JS dependency graph. Changes to package manifests or shared tooling also check peer dependencies.
- Shared JS tooling, pnpm and root Nix inputs run root checks and all JS labs. Shared CI and unknown root inputs select every lab.
- Documentation alone runs formatting, not product builds.

Register a lab by passing `js:<name>` or `native:<name>` to `affected.sh` in `ci.yml`. Expose its output, call its reusable workflow conditionally, and include its expected result in `CI passed`. Follow [Cy’s example](.github/workflows/ci-cy.yml) for a JS lab. Native workflows supply their own tools and skip the JS setup action. Run `bash .github/test-affected.sh` on Linux to check routing.

Wait for **CI passed** before squash-merging. It rejects detection failures and unexpected skips. Releases are independent: CI does not deploy labs.
