# Cyanlabs

Cyanlabs is a public software factory. Each product lives in `labs/<name>/` and can stay here indefinitely or graduate to its own repository. Labs share development tools, not application code or release schedules.

- [Cy](labs/cy/README.md) is a personal productivity system. Its CLI, API, packages, architecture and operating instructions live in `labs/cy/`.
- The root owns [workspace discovery and dependency versions](pnpm-workspace.yaml), the JS lockfile, [development shells](flake.nix), [Vite+ checks](vite.config.ts) and [CI](.github/workflows/ci.yml).

## Work on one lab

From the repository root on Linux (x86-64) or macOS (Apple Silicon), use Nix with flakes enabled:

```sh
nix develop
pnpm -r list --depth -1
pnpm --filter cyanlabs --filter '@cyanlabs/cy-cli...' install --frozen-lockfile
pnpm --filter @cyanlabs/cy-cli build
```

The default shell provides Node 26, pnpm 12 and nixfmt. Optionally review [`.envrc`](.envrc) and the flake, then run `direnv allow` with direnv and nix-direnv installed. Neither method starts services.

This example installs the root tools (`cyanlabs`), the Cy CLI and its dependencies (`...`), then builds only the CLI. Substitute your package name and script to work on another lab. To work on Cy with PostgreSQL and restic, use [Cy’s shell and test commands](labs/cy/README.md#working-in-the-repository).

## Add a lab

1. Start in `labs/<name>/` with the upstream layout for your stack. Document its commands and native prerequisites there. Keep non-JS tooling such as a Cargo workspace and lockfile inside the lab.
2. For a compatible JS lab, name its package `@cyanlabs/<name>`. If it needs multiple packages, use `@cyanlabs/<name>-<part>`. pnpm discovers lab roots and their `apps/*` and `packages/*` directories. These are options, not required scaffolding.
3. Use `catalog:` for external dependencies and `workspace:*` within a lab. Run `pnpm install` from the root and commit the updated lockfile. Keep secrets and private data out of this public repository.
4. Keep lab-specific checks in the lab. To participate in the root Vite Task runs, define `build:task` or `test:task` in the package’s `vite.config.ts`. Wire in framework-specific type checks separately when the root TypeScript configuration does not apply.

## Repository checks

For the whole workspace, run `pnpm install --frozen-lockfile`, then `pnpm peers check`, `pnpm check`, `pnpm knip` and `pnpm check:types` from the root. The root runs shared checks and discovers lab checks through Vite Task (`lint:task`, `check:types:task`). Keep product rules in the lab, including any [Knip workspace settings](knip.ts). `pnpm build` and `pnpm test` run participating packages’ tasks. The full test suite currently needs Cy’s native tools:

```sh
nix develop .#cy -c pnpm test
```

## CI and releases

[CI](.github/workflows/ci.yml) runs on every PR and push to `main`. Formatting, root lint and type checks, peer checks and Knip’s workspace dependency analysis are shared. [Change detection](.github/affected.sh) selects additional lab checks:

- Code under `labs/<name>/` or changes to `ci-<name>.yml` select that lab. A move between labs selects both.
- README, agent, glossary and documentation changes alone don’t trigger product builds.
- Shared inputs (including the lockfile, Nix, CI setup and root configuration) and unknown root files select every lab.

To register a lab, add a reusable workflow like [Cy’s](.github/workflows/ci-cy.yml). In `ci.yml`, pass its directory name to `affected.sh`, expose the output, call the workflow conditionally and add its expected result to `CI passed`. Keep native tools and tests in that workflow. Run `bash .github/test-affected.sh` on Linux to check routing.

Wait for **CI passed** before squash-merging. It requires successful detection and shared checks, successful selected labs and only intentional skips. Releases are independent: CI does not deploy labs.
