# Workspace scripts in Cy

12 Dec 2026

**Expose contributor commands through pnpm scripts. Keep build prerequisites in Vite Task.** [Vite+ 1.9.0](https://viteplus.dev/guide/local-cli#best-practices) recommends scripts calling `vp` directly. The project-local binary needs no global install. Use `pnpm exec vp` interactively.

## Names and arguments

- [pnpm 12.9.0](https://pnpm.io/cli/run#options) and [`vp run`](https://viteplus.dev/guide/run#additional-arguments) forward arguments after the script or task name. Put runner options before the name. For a package script targeting Vitest, `pnpm --filter @cyanlabs/cy-api test status -t reports` forwards both filters without a `--` separator.
- [`vp test`](https://viteplus.dev/guide/test) invokes Vitest. `vp run test` resolves a script or configured task. Within one package, [the same name cannot appear in both](https://viteplus.dev/guide/run#task-definitions). A wrapper and its task need distinct names; [Crust’s `:task` suffix](https://github.com/chenxin-yan/crust/blob/86ef5b839023bb9d2116bef50eddfc8856525bb4/vite.shared.ts) is a convention, not a requirement.

## Checks and builds

- [By default](https://viteplus.dev/config/run), `vp run` caches `run.tasks` but not `package.json` scripts. Keep Cy’s process tests uncached (`cache: false`). Preserve [`dependsOn`](https://viteplus.dev/config/run#dependson): API tests need `build:task`; CLI tests need both `build:task` and `@cyanlabs/cy-api#build:task`. Direct `vp test` bypasses these prerequisites.
- Vite+ recommends [`vp check`](https://viteplus.dev/guide/check) for development. It checks formatting first, then lint and TypeScript diagnostics with both `lint.options.typeAware` and `typeCheck` enabled. Formatting failure stops it unless `--continue-on-error` is set. It doesn’t run Cy’s separate `tsc --noEmit`, nixfmt, architecture, Effect or test commands.

## Test selection

[Vitest 5.1.2 projects](https://vitest.dev/guide/projects) let one process run multiple configurations. With `test.projects`, include root tooling tests explicitly. Repeat `--project` to select named projects. [Positional filters](https://vitest.dev/guide/filtering) match file paths by substring; `-t` matches full test names by regex.

Cy uses one `test:task` name across packages. A root `vp run -r test:task` keeps execution package-local, so runtime tests can resolve paths relative to each app. The task name describes the intent; each workspace owns its inputs, prerequisites and cache policy.
