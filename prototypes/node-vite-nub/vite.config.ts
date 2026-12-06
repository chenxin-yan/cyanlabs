import { defineConfig } from 'vite-plus';

// Workspace-root Oxfmt/Oxlint settings (Vite+ reads these from every package) and the
// root tooling tests. Generated files, evidence and build output are not source formats.
const generated = ['evidence/**', '.sources/**', 'packages/db/migrations/**', '**/build/**', '**/.svelte-kit/**'];
// apps/web task outputs (restored on a hit).
const kitGenerated = [
  'apps/web/.svelte-kit/*.json',
  'apps/web/.svelte-kit/*.d.ts',
  'apps/web/.svelte-kit/types/**',
  'apps/web/.svelte-kit/generated/**',
  'apps/web/node_modules/$app/**',
];
const webBuild = ['apps/web/build/**', 'apps/web/.svelte-kit/output/**'];
const appBuilds = ['apps/api/dist/**', 'apps/cli/.crust/**'];
const not = (globs: string[]) => globs.map(glob => `!${glob}`);
// Inputs of every cached root task: automatic tracking, plus toolchain (Nix Node/pnpm) and dependency
// identity, which tracking cannot see in the Nix store, minus evidence logs and app build output
// (svelte-check and adapter-node read it). Negative globs cannot drop a parent's listing, so a build directory
// appearing or disappearing still costs one extra miss in tasks that scan the apps.
const inputs = [{ auto: true }, 'flake.lock', 'pnpm-lock.yaml', ...not(['evidence/**', ...webBuild, ...appBuilds])];

export default defineConfig({
  fmt: {
    singleQuote: true,
    printWidth: 120,
    arrowParens: 'avoid',
    sortPackageJson: false,
    svelte: true,
    ignorePatterns: generated,
  },
  lint: {
    // Listing plugins replaces Oxlint's defaults, so keep them next to import.
    plugins: ['import', 'typescript', 'unicorn', 'oxc'],
    // Oxlint's default severity for correctness is a warning, which exits 0.
    categories: { correctness: 'error' },
    rules: { 'import/no-cycle': ['error', { ignoreTypes: false }] },
    ignorePatterns: generated,
  },
  // format-lint.test.ts spawns vp fmt/lint several times; 5 s is too tight under `vp run` tracking.
  test: { include: ['tooling/**/*.test.ts'], testTimeout: 30_000 },
  // Vite Task graph. Packages own their tasks: cached or ordered ones in their own vite.config.ts
  // (`run.tasks`), plain uncached ones as package.json scripts (Vite Task caches scripts only when
  // run.cache enables it). The root holds its own checks, the tooling tests, the aggregates and,
  // as the one temporary exception, the apps/web tasks (below). Internal packages are
  // source-only: no build tasks; consumers fingerprint package sources through automatic file
  // tracking. `pkg#task` names package tasks; nested `vp run` entries are inlined.
  run: {
    tasks: {
      // Non-emitting checks: fingerprinted, nothing restored.
      typecheck: {
        command: 'tsc --noEmit -p tsconfig.json',
        cache: { input: inputs, output: [] },
      },
      static: { command: 'vp check', cache: { input: inputs, output: [] } },
      test: {
        command: 'vp test run',
        // format-lint.test.ts writes and deletes scratch files there.
        cache: { input: [...inputs, '!tooling/.format-lint-*/**'], output: [] },
      },
      // apps/web tasks, each defined only here, are the one exception to package-owned tasks while
      // apps/web keeps the TS6 companion: `vp run` evaluates every package config to find tasks,
      // and apps/web's `vite-plus` import would load its TS6-context core into the runner next
      // to the root one (evidence/2026-11-08/fix/item3/web-tasks-in-package/). They move into
      // apps/web/vite.config.ts when the companion goes. Tasks of the root package set `cwd`, so
      // globs are relative to the probe root; `vp run` puts the root node_modules/.bin first, so
      // app-local bins go through `vpx` (the root `vp` would load the TS7-context core in Kit's build).
      // Tasks receive only declared env vars (`cache.env`, `cache.untrackedEnv`, Vite Task's
      // defaults), so each one a Kit build reads must be declared, as PROBE_RELEASE is below.
      // Kit generation before checks; the check before the build so they never write .svelte-kit together.
      'web:sync': {
        command: 'vpx svelte-kit sync',
        cwd: 'apps/web',
        // Kit's write_if_changed reads the files it generates.
        cache: { input: [...inputs, ...not(kitGenerated)], output: kitGenerated },
      },
      'web:check': {
        command: 'vpx svelte-check --tsgo --incremental --tsconfig ./tsconfig.json --fail-on-warnings',
        cwd: 'apps/web',
        dependsOn: ['web:sync'],
        // The incremental cache is svelte-check's own state, not an input or an artifact.
        cache: { input: [...inputs, '!apps/web/.svelte-kit/.svelte-check/**'], output: [] },
      },
      'web:build': {
        command: 'vpx vp build',
        cwd: 'apps/web',
        dependsOn: ['web:check'],
        // PROBE_RELEASE becomes Kit's version name (apps/web/vite.config.ts); Vite cannot report it.
        // '!apps/web' drops the apps/web listing, so a deleted build/ is restored, not rebuilt.
        // Kit regenerates .svelte-kit from tracked sources at build start and reads it back.
        cache: {
          env: ['PROBE_RELEASE'],
          input: [...inputs, '!apps/web', '!apps/web/.svelte-kit/**'],
          output: webBuild,
        },
      },
      // Playwright against the production web build and the API release build, on plain Node.
      'web:test': {
        command: 'vpx playwright test',
        cwd: 'apps/web',
        dependsOn: ['web:build', '@probe/api#build'],
        cache: false,
      },
      // Release artifacts of the applications; internal packages have none.
      build: ['vp run web:build', 'vp run @probe/cli#build', 'vp run @probe/api#build'],
      ci: ['vp run typecheck', 'vp run static', 'vp run test', 'vp run @probe/api#test', 'vp run build'],
      'side-effect': { command: 'node tooling/side-effect.mjs', cache: false },
      // Fixture for tooling/task-cache.mjs: succeeds only when the declared untracked secret
      // reaches the task and the undeclared one does not.
      passthrough: {
        command: 'node -e "process.exit(process.env.PROBE_CACHE_TOKEN && !process.env.PROBE_CACHE_SECRET ? 0 : 1)"',
        cache: { untrackedEnv: ['PROBE_CACHE_TOKEN'], input: [] },
      },
    },
  },
});
