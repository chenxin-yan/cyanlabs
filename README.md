# Cyanlabs

Cyanlabs is a monorepo for independent products. Each lab lives in `labs/<name>/` and can stay here or move to its own repository. Labs share development tools, not application code or release schedules.

- [Cy](labs/cy/README.md) is a personal productivity system. Its CLI, API, packages, architecture and operating instructions live in `labs/cy/`.
- [Schwa](labs/schwa/README.md) is a macOS dictation experiment. Its Rust workspace includes a menu-bar demo and a headless session engine.
- The root owns [workspace discovery and dependency versions](pnpm-workspace.yaml), the JS lockfile, the [shared development shell](flake.nix), [Vite+ checks](vite.config.ts) and [CI](.github/workflows/ci.yml).

## Work on one lab

Follow the lab’s README for its native toolchain. For a JavaScript lab, start at the repository root on Linux (x86-64) or macOS (Apple Silicon) with Nix flakes enabled:

```sh
nix develop
pnpm -r list --depth -1
node scripts/check-workspaces.ts
pnpm --filter cyanlabs --filter '@cy/cli...' install --frozen-lockfile
pnpm --filter @cy/cli build
```

The default shell provides Node 26, pnpm 12 and nixfmt. It does not start services.

This builds only the CLI. The `...` selects its dependencies, not every package in the lab. For a whole lab, select its directory and child packages as in [Cy’s setup](labs/cy/README.md#working-in-the-repository).

### Automatic shells (optional)

With [direnv](https://direnv.net/docs/hook.html) and [nix-direnv](https://github.com/nix-community/nix-direnv), review each `.envrc` and the Nix files it loads, then run `direnv allow` in that directory. The nearest `.envrc` applies to its whole subtree. The [root](.envrc) selects the shared shell. [Cy](labs/cy/.envrc) and [Schwa](labs/schwa/.envrc) each extend it for their own subtree. For [Schwa’s Rust and Vite+ tools](labs/schwa/README.md#development-shell), use `nix develop .#schwa` from the root or allow `labs/schwa/.envrc` in that directory.

Changes to watched Nix files can reload without another approval. If evaluation fails, nix-direnv can reuse the last working shell (`NIX_DIRENV_DID_FALLBACK=1`). Run the lab’s explicit `nix develop` command to see the error.

## Add a lab

1. Start in `labs/<name>/` with the upstream layout for your stack. Document its commands and native prerequisites there. Keep non-JS tooling such as a Cargo workspace and lockfile inside the lab. Labs with independent toolchains can use a lab-local `flake.nix` and `flake.lock` instead of inheriting the JS tools. Keep secrets and private data out of this public repository.
2. JS labs need a `package.json`. Native labs can opt into Vite+ task discovery with a private manifest, as [Schwa](labs/schwa/README.md#optional-vite-shortcuts) does. Keep the native build independent of pnpm. Use `<lab>` for the private root and `@<lab>/<part>` for private packages (for example, `cy` and `@cy/core`). Reserve `@cyanlabs/*` for packages published to npm.
3. Use `catalog:` for external JS dependencies and `workspace:*` for private links within a lab. Set `"private": true` on internal packages. pnpm discovers lab roots and their `apps/*` and `packages/*` directories. From the root, validate the manifests with `node scripts/check-workspaces.ts`, then run `pnpm install` and commit the updated lockfile.
4. Keep checks in the lab. Use the [script conventions](#javascript-scripts) for JS packages and [register the lab in CI](#ci-and-releases).

## JavaScript scripts

Use `pnpm run` to list commands in the current package. The [root scripts](package.json) run across the workspace. Use `pnpm --filter <package> <command>` for one package.

- Keep tool configuration in its standard location. Put standalone utilities in the owning workspace’s `scripts/` directory and tests in `test/`. For example, the [manifest check](scripts/check-workspaces.ts) belongs to the repository; [Cy’s architecture tests](labs/cy/test/runtime/architecture.test.ts) belong to the lab. Use a separate package for a shared library or a toolchain with its own dependencies and lifecycle.
- Put commands people run in `package.json`: `dev`, `build`, `test`, `check`, `lint` and `format`. Add only the commands the package needs.
- Use `check:<subject>` for a focused check (e.g. `check:types` or `check:deps`). Use `:fix` for commands that rewrite source files. Keep generation explicit, such as `pnpm --filter @cy/db generate`.
- Put prerequisites and caching in `vite.config.ts`. Use the suffix `:task` to distinguish a [Vite task](https://viteplus.dev/guide/run#task-definitions) from its pnpm script. The root discovers these names with `vp run -r`:

| Root command                      | Task selected in participating packages | Example                                                                                 |
| --------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------- |
| `pnpm build`                      | `build:task`                            | [Build the API](labs/cy/apps/api/vite.config.ts)                                        |
| `pnpm test`                       | `test:task`                             | [Build the CLI and API before CLI tests](labs/cy/apps/cli/vite.config.ts)               |
| `pnpm check:types`                | `check:types:task`                      | [Type-check the root tools](vite.config.ts) and [Cy](labs/cy/vite.config.ts) separately |
| `pnpm format` / `pnpm format:fix` | `format:task` / `format:fix:task`       | [Cy Nix files](labs/cy/vite.config.ts) alongside the root flake and Oxfmt               |
| `pnpm check`                      | `check:task`                            | [Root checks](vite.config.ts) and [Cy’s checks](labs/cy/vite.config.ts)                 |

Run `pnpm exec vp run -r --dry-run test:task` to see which suites and builds will run. Replace `test:task` with any task in the table to check its coverage.

## Repository checks

**Before installation**, run `node scripts/check-workspaces.ts` from the repository root. It checks private package names, `workspace:*` links and cross-lab dependencies, including named `npm:` and `workspace:` aliases. It needs Node and pnpm but no installed packages. CI runs the same command. If dependencies are out of date, pnpm scripts stop instead of installing them automatically.

After `pnpm install --frozen-lockfile`, run `pnpm check` for all JS static checks: formatting, lint, TypeScript, lab checks, peers, [Knip](knip.ts) and workspace declarations. It does not build applications or run tests. Use `pnpm check:fix` to apply available format and lint fixes, then recheck.

Use `pnpm lint` for Oxlint alone and `pnpm format` for formatting alone. Each has a matching `:fix` command. `pnpm check:deps` runs Knip. A fresh pnpm install rejects declared workspace cycles.

Never import another lab’s implementation. The manifest check does not inspect source code. Review import aliases, relative paths, computed imports and indirect re-exports across lab boundaries.

The JS test suite needs Cy’s native tools:

```sh
nix develop .#cy -c pnpm test
```

## CI and releases

On PRs and pushes to `main`, [CI](.github/workflows/ci.yml) uses the [changed paths](.github/affected.sh) to select jobs. Only detection and the required **CI passed** gate always run. When the root flake or lockfile, a lab’s `nix/dev-shell.nix` or its `rust-toolchain.toml` changes, the detection job also runs `nix flake check --no-build --all-systems`. This catches a compiler pin mismatch without building either platform’s toolchain.

| Job                           | What it checks                                                                                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checks (repository)           | `pnpm exec vp fmt --check '**/*.md'` checks Markdown. Shared changes also run `pnpm check:root` for the root flake, formatting, lint and TypeScript config. |
| Checks (JavaScript workspace) | `pnpm peers check` checks peer dependencies. `pnpm check:deps` runs Knip.                                                                                   |
| Lab workflow                  | Code and workflow changes select the owning lab. Shared JS and root Nix inputs select all JS labs. Unknown shared inputs select all labs.                   |

Markdown at the root of the repository or a lab, or in their `docs/` trees, needs formatting only. Native code changes alone need no pnpm jobs. A change to a native lab’s `package.json` or `vite.config.ts` also selects **Checks (JavaScript workspace)**, which loads the task definitions without running Cargo.

Detection fails if a new or modified file under `labs/<name>/` or a workflow named `.github/workflows/ci-<name>.yml` has no registered lab. The Markdown paths above are exempt. Deletions are allowed so you can remove a lab and its registration together.

**Register a lab:** In [`ci.yml`](.github/workflows/ci.yml), pass `js:<name>` or `native:<name>` to `affected.sh`. Expose the output, call the reusable workflow conditionally and add it to both `needs` and the result checks in `CI passed`. A skipped job is valid only when detection excluded it. [Cy’s workflow](.github/workflows/ci-cy.yml) uses the [JS setup action](.github/actions/setup/action.yml); native workflows provide their own tools.

Wait for **CI passed** before squash-merging. CI does not deploy labs.
