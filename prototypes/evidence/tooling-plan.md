# Tooling probe — issue 23

## Recommendation

Run one disposable, minimal Bun/Turbo workspace probe pinned exactly to **oxlint 1.85.0, oxfmt 0.70.0, Svelte 5.57.1, TypeScript 6.0.3, Turbo 2.11.3** (registry latest observed 2026-09-24; candidate pins, not approved production versions). These versions were queried from the [npm registry](https://registry.npmjs.org/); no repository/node_modules was touched. Oxfmt's npm path requires Node, so use Node `>=20.19.0` or `>=22.12.0` for that tooling invocation (both Oxlint and Oxfmt package metadata specify this engine range); this does not imply Node app runtime.

Use Oxlint for supported source lint/rules and a **small checker using parsers already present in the probe** for resolved workspace-policy checks: TypeScript Compiler API for `.ts` ASTs; `svelte/compiler` `parse(source,{modern:true})` for `.svelte`, examining `ast.instance?.content.body` and `ast.module?.content.body` for imports. The installed Svelte 5.57.1 declarations type these as `Program` and expose both script slots; a private-temp smoke test confirmed ordinary and `lang="ts"` script imports are `ImportDeclaration` nodes. No hand-written parser.

### Important boundary / blocker

Oxlint can lint TypeScript and its import rules, but it is a CLI linter, not a published general-purpose Oxc TS-import-AST extraction API. Its `import/no-cycle` rule is usable for TS sources with `ignoreTypes: false`; default is `true`. Oxlint does not parse `.svelte` files as lint inputs (Oxc compatibility excludes Svelte); do **not** claim the Oxlint rule covers Svelte script imports. Svelte compiler parsing is the supported narrow bridge for the architecture checker. If the owner requires Oxlint-only coverage of `.svelte` imports or template linting, that is a tooling blocker requiring owner scope/tool decision—not a reason to invent/maintain a parser or claim a skipped fixture passed.

### Probe acceptance cases

Create only temporary fixture packages/files representing the README contract; run the gate expecting each forbidden fixture to fail and an allowed control to pass:

1. web imports a Module's private Store/server entry.
2. one Module imports another Module's `/server` entry.
3. cross-workspace source reached by TS path alias and by relative path (both fail; canonical exported package subpath control passes).
4. a two-package **type-only** import cycle.
5. Svelte instance and module script imports exercising the same restrictions, including `lang="ts"`.

Also assert the rule/checker doesn't silently omit any files (negative case results identify the fixture). Don't enlarge this into a production architecture or build design.

## Smallest concrete tooling work

1. **Oxfmt:** in the temporary root config enable Svelte (`"svelte": true`); install Svelte alongside Oxfmt. Run `oxfmt --check <fixture paths>` then `oxfmt --write <fixture paths>` and re-check. The npm package is required for `.svelte`; standalone binary support is not equivalent. This path is explicitly Node/Prettier-backed for Svelte, while embedded JS/TS formatting is native.
2. **Oxlint:** run `oxlint --deny import/no-cycle --import-plugin` with an explicit JSON config (or equivalent config with `plugins:["import"]`, rule at error, setting `ignoreTypes:false`). Add restricted-import rules for direct canonical specifiers where useful, but do not treat written-name restrictions as filesystem resolution.
3. **Architecture checker:** walk only workspace source files; extract import/re-export/import-type, literal dynamic import, and require edges from compiler ASTs; use workspace/package metadata and TS resolution/config aliases to classify targets; enforce canonical cross-workspace names + public exports and Module DAG/entry rules. Keep one checker entry and focused fixtures. The checker is required for aliases/relative path resolution and Svelte; Oxlint's no-restricted-imports only compares import specifiers and ignores computed `import(expr)`.
4. **Turbo:** add a scriptless transit node using documented config shape `"transit":{"dependsOn":["^transit"]}`; have cached source-consuming checks depend on `transit`. Keep actual generated-artifact prerequisites as real task edges. For the probe, run a consumer check/build twice, edit a dependency's source and prove the dependent reruns; for artifact restoration, build once, delete its declared output, run again with cache available and prove output is restored. A cache hit without a declared `outputs` glob restores no files.
5. Mark stateful/external side effects explicitly `"cache":false` (e.g. deployment, migrations, skill install/link, infra apply, external-state checks); keep persistent dev/watch tasks `"persistent":true,"cache":false`. Smoke-check each side-effect command executes on repeated Turbo invocation. Avoid custom `inputs` in this probe unless needed; if present preserve defaults with `$TURBO_DEFAULT$`.

## Verified published APIs / commands

- Oxfmt docs say Svelte `.svelte` requires installed `svelte` and enabled `svelte` option; npm formatter CLI supports `--check` and `--write`. [Language support](https://oxc.rs/docs/guide/usage/formatter/language-support.html), [CLI](https://oxc.rs/docs/guide/usage/formatter/cli.html), [versioned Oxfmt 0.70.0 schema](https://unpkg.com/oxfmt@0.70.0/configuration_schema.json) (`svelte`: true enables; default disabled; depends on `svelte/compiler`).
- Oxlint documents `import/no-cycle` configuration with `plugins:["import"]`; `ignoreTypes` defaults true and must be false. CLI form includes `oxlint --deny import/no-cycle --import-plugin`. [Rule docs](https://oxc.rs/docs/guide/usage/linter/rules/import/no-cycle.html). `eslint/no-restricted-imports` covers static imports and string-literal dynamic imports, not computed sources. [Rule docs](https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-restricted-imports.html).
- Svelte Compiler API exports `parse`; modern AST Root has `instance` and `module`; Script has `content: Program`. [Compiler API](https://svelte.dev/docs/svelte/svelte-compiler), [versioned 5.57.1 public declarations](https://unpkg.com/svelte@5.57.1/types/index.d.ts). Confirmed the AST shape in a temp-only runtime smoke test with both JS and TS scripts.
- Turbo transit-node documented example is exactly `transit: { dependsOn: ["^transit"] }`; tasks can depend on it without a matching package script. Docs specify outputs are required to restore task artifacts; side effects use `cache:false`; persistent tasks are uncached. [Task configuration](https://turborepo.dev/docs/crafting-your-repository/configuring-tasks), [configuration reference](https://turborepo.dev/docs/reference/configuration).
- Node requirement and package versions are primary registry package metadata: [oxlint 1.85.0](https://registry.npmjs.org/oxlint/1.85.0), [oxfmt 0.70.0](https://registry.npmjs.org/oxfmt/0.70.0), [Svelte 5.57.1](https://registry.npmjs.org/svelte/5.57.1), [TypeScript 6.0.3](https://registry.npmjs.org/typescript/6.0.3), [Turbo 2.11.3](https://registry.npmjs.org/turbo/2.11.3).

## Contract fit and assumptions

This probes exactly the outstanding gate categories, not the full Issue 23 stack (Effect, runners, infrastructure, Nix, etc.). Its result only validates these pinned tools/runtime and fixtures; versions are not production pins. Assumes probe can include TypeScript as a direct parser dependency (already a planned language/compiler dependency) and Svelte as the compiler dependency, and that the architecture gate may be one small checker alongside Oxlint. A full Svelte template/accessibility linter was explicitly not selected; `svelte-check`/compiler diagnostics remain complementary, not substitutes for import fixture coverage.

## Repository context retrieved

1. `README.md` (lines 42-75) — source-workspace contract, module entry points, dependency/fixture requirements.
2. `README.md` (lines 108-141) — versions, checks, Turbo cache/artifact and uncached side-effect requirements.
3. `docs/adr/0008-monorepo-contract.md` (lines 5-19) — accepted package locality and selected tool limitations.
4. `docs/research/monorepo-tooling.md` (lines 7-12, 20-25, 33-35) — prior evidence and known unverified areas.

Start at `README.md` lines 69-75: it is the binding acceptance contract for the architecture fixtures; this note narrows its tooling probe without changing the architecture.
