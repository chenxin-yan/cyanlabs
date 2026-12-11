# Sharing TypeScript configuration in a monorepo

11 Dec 2026

**TypeScript recommends sharing common compiler options through inheritance.** None of the TypeScript, pnpm or Vite+ guidance reviewed ranks a root `tsconfig.base.json`, a config directory or a named workspace package as the preferred layout.

## Recommendations vs examples

- **TypeScript** [recommends centralizing common options](https://www.typescriptlang.org/docs/handbook/project-references.html#overall-structure) when managing multiple projects. The [5.0 release notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-0.html#supporting-multiple-configuration-files-in-extends) show `packages/front-end/src/tsconfig.json` extending `../../../tsconfig.base.json` and an npm preset. The [`extends` reference](https://www.typescriptlang.org/tsconfig/extends.html) shows `configs/base.json`. These are examples, not naming or placement rules.
- **pnpm** documents how to depend on a local package: [`workspace:`](https://pnpm.io/workspaces#workspace-protocol-workspace) prevents resolution from the registry. It does not require packaging a shared config.
- **Vite+ 1.9.0** [recommends root overrides](https://viteplus.dev/guide/monorepo) rather than package-level `lint` and `fmt` blocks in `vite.config.ts`. That advice concerns linting and formatting, not where to store TypeScript options.

## Choosing a layout

For one repo-local preset, start with a root `tsconfig.base.json`. Group several related presets in `configs/`. Use a named workspace package when consumers benefit from an explicit dependency and a stable package name instead of relative paths. These are maintenance choices, not tool requirements.

Keep project inputs and output paths local by default. Under [`extends`](https://www.typescriptlang.org/tsconfig/extends.html), relative paths resolve from the file that declares them. A child’s `files`, `include` and `exclude` replace the corresponding base values. `references` is never inherited.

**Sharing options does not require project references.** Use `references` to describe dependencies between TypeScript projects for `tsc -b`. For that workflow, the [handbook](https://www.typescriptlang.org/docs/handbook/project-references.html#overall-structure) recommends a separate solution `tsconfig.json` with references to the leaf projects and `files: []` to avoid compiling files twice. [TypeScript 7](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) can build independent projects in parallel; the dependency graph, not the base file’s location, limits that parallelism.
