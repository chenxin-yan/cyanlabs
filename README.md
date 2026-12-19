# Cyanlabs

Cyanlabs is a monorepo for independent products. Each lab lives in `labs/<name>/` and can stay here or move to its own repository. Labs share development tools, not application code or release schedules.

- [Cy](labs/cy/README.md) is a personal productivity system. Its CLI, API, packages, architecture and operating instructions live in `labs/cy/`.
- The root owns [workspace discovery and dependency versions](pnpm-workspace.yaml), the JS lockfile, the [shared development shell](flake.nix), [Vite+ checks](vite.config.ts) and [CI](.github/workflows/ci.yml).

## Work on one lab

Follow the lab’s README for its native toolchain. For a JavaScript lab, start at the repository root on Linux (x86-64) or macOS (Apple Silicon) with Nix flakes enabled:

```sh
nix develop
pnpm -r list --depth -1
pnpm --filter cyanlabs --filter '@cy/cli...' install --frozen-lockfile
pnpm --filter @cy/cli build
```

The default shell provides Node 26, pnpm 12 and nixfmt. It does not start services.

This builds only the CLI. The `...` selects its dependencies, not every package in the lab. For a whole lab, select its directory and child packages as in [Cy’s setup](labs/cy/README.md#working-in-the-repository).

### Automatic shells (optional)

With [direnv](https://direnv.net/docs/hook.html) and [nix-direnv](https://github.com/nix-community/nix-direnv), review each `.envrc` and the Nix files it loads, then run `direnv allow` in that directory. The nearest `.envrc` applies to its whole subtree. The [root](.envrc) selects the shared shell; [Cy](labs/cy/.envrc) selects its own shell for all its apps and packages.

Changes to watched Nix files can reload without another approval. If evaluation fails, nix-direnv can reuse the last working shell (`NIX_DIRENV_DID_FALLBACK=1`). Run the lab’s explicit `nix develop` command to see the error.

## Add a lab

1. Start in `labs/<name>/` with the upstream layout for your stack. Document its commands and native prerequisites there. Keep non-JS tooling such as a Cargo workspace and lockfile inside the lab. Labs with independent toolchains can use a lab-local `flake.nix` and `flake.lock` instead of inheriting the JS tools. Keep secrets and private data out of this public repository.
2. Only JS labs need a `package.json`. Use `<lab>` for the private root and `@<lab>/<part>` for private packages (for example, `cy` and `@cy/core`). Reserve `@cyanlabs/*` for packages published to npm.
3. For JS workspaces, set `"private": true` on internal packages. Use `catalog:` for external dependencies and `workspace:*` for internal ones. pnpm discovers lab roots and their `apps/*` and `packages/*` directories. Run `pnpm install` from the root and commit the updated lockfile.
4. Keep checks in the lab. Use the [script conventions](#javascript-scripts) for JS packages and [register the lab in CI](#ci-and-releases).

## JavaScript scripts

Use `pnpm run` to list commands in the current package. The [root scripts](package.json) run across the workspace. Use `pnpm --filter <package> <command>` for one package.

- Put commands people run in `package.json`: `dev`, `build`, `test`, `check`, `lint` and `format`. Add only the commands the package needs.
- Use `check:<subject>` for a focused check and `:fix` for commands that rewrite source files. For example, [Cy](labs/cy/package.json) owns `check:architecture`.
- Put prerequisites and caching in `vite.config.ts`. Use the suffix `:task` to distinguish a [Vite task](https://viteplus.dev/guide/run#task-definitions) from its pnpm script. The root discovers these names with `vp run -r`:

| Root command                 | Task selected in participating packages | Example                                                                                  |
| ---------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------- |
| `pnpm build`                 | `build:task`                            | [Build the API](labs/cy/apps/api/vite.config.ts)                                         |
| `pnpm test`                  | `test:task`                             | [Build the CLI and API before CLI tests](labs/cy/apps/cli/vite.config.ts)                |
| `pnpm check:types`           | `check:types:task`                      | [Type-check the root tools](vite.config.ts) and [Cy](labs/cy/vite.config.ts) separately  |
| `pnpm check` and `pnpm lint` | `check:extra:task`                      | [Cy’s architecture and Nix checks](labs/cy/vite.config.ts), in addition to shared checks |

Run `pnpm exec vp run -r --dry-run test:task` to see which suites and builds will run. Replace `test:task` with any task in the table to check its coverage.

## Repository checks

From the root, run `pnpm install --frozen-lockfile`, then `pnpm peers check`, `pnpm check`, [`pnpm knip`](knip.ts) and `pnpm check:types`. The JavaScript test suite currently needs Cy’s native tools:

```sh
nix develop .#cy -c pnpm test
```

## CI and releases

On PRs and pushes to `main`, [CI](.github/workflows/ci.yml) uses the [changed paths](.github/affected.sh) to select jobs. Only detection and the required **CI passed** gate always run.

| Job                  | What it checks                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Repository tooling   | `pnpm format:docs` checks Markdown. Shared changes also run `pnpm check:root` for the root flake, formatting, lint and TypeScript config. |
| JavaScript workspace | Knip checks dependencies across JS packages. Manifest or shared tooling changes also run `pnpm peers check`.                              |
| Lab workflow         | Code and workflow changes select the owning lab. Shared JS and root Nix inputs select all JS labs. Unknown shared inputs select all labs. |

Markdown at the root of the repository or a lab, or in their `docs/` trees, needs formatting only. Native code changes alone need no pnpm jobs.

**Register a lab:** In [`ci.yml`](.github/workflows/ci.yml), pass `js:<name>` or `native:<name>` to `affected.sh`. Expose the output, call the reusable workflow conditionally and add it to both `needs` and the result checks in `CI passed`. A skipped job is valid only when detection excluded it. [Cy’s workflow](.github/workflows/ci-cy.yml) uses the [JS setup action](.github/actions/setup/action.yml); native workflows provide their own tools.

Wait for **CI passed** before squash-merging. CI does not deploy labs.
