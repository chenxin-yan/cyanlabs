import { defineConfig } from 'vite-plus';

// Workspace-root Oxfmt/Oxlint settings (Vite+ reads these from every package) and the
// root tooling tests. Generated files, evidence and build output are not source formats.
const generated = ['evidence/**', '.sources/**', 'packages/db/migrations/**', '**/build/**', '**/.svelte-kit/**'];
// Vite Task outputs (restored on a hit).
const kitGenerated = [
  'apps/web/.svelte-kit/*.json',
  'apps/web/.svelte-kit/*.d.ts',
  'apps/web/.svelte-kit/types/**',
  'apps/web/.svelte-kit/generated/**',
  'apps/web/node_modules/$app/**',
];
const webBuild = ['apps/web/build/**', 'apps/web/.svelte-kit/output/**'];
const cliBuild = ['apps/cli/.crust/**'];
const not = (globs: string[]) => globs.map(glob => `!${glob}`);
// Inputs of every cached task: automatic tracking, plus toolchain (Nix Node/pnpm) and dependency
// identity, which tracking cannot see in the Nix store, minus evidence logs and build output
// (svelte-check and adapter-node read it). Negative globs cannot drop a parent's listing, so a build directory
// appearing or disappearing still costs one extra miss in tasks that scan apps/web or apps/cli.
const inputs = [{ auto: true }, 'flake.lock', 'pnpm-lock.yaml', ...not(['evidence/**', ...webBuild, ...cliBuild])];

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
  // Vite Task graph (`vp run <task>`). Tasks belong to the root package and set `cwd`, so
  // input/output globs are relative to the probe root. Internal packages are source-only:
  // no build tasks; consumers fingerprint package sources through automatic file tracking.
  // `vp run` puts only the root node_modules/.bin on PATH, so app-local bins go through
  // `vpx` (local bins only; `vp exec` would disable the cache). In apps/web that includes
  // `vp` itself: the root bin would load a second (TS7-context) core next to Kit's.
  // Kit tasks fingerprint the whole environment: Kit calls loadEnv(mode, dir, '') and the
  // Vite+ core reports that as a tracked query (evidence/RESULTS.md, gate 5).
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
      'api:test': {
        command: 'vp test run --project portable',
        cwd: 'apps/api',
        cache: { input: inputs, output: [] },
      },
      // Kit generation before checks; the check before the build so they never write .svelte-kit together.
      'web:sync': {
        command: 'vpx svelte-kit sync',
        cwd: 'apps/web',
        // Kit's write_if_changed reads the files it generates.
        cache: {
          input: [...inputs, ...not(kitGenerated)],
          output: kitGenerated,
        },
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
      // crust build: bundle in .crust/root/bin, generated skills in .crust/root/skills and
      // .crust/artifacts/skills, manifest in .crust/manifest.json. The embedded Bun's bundler
      // reads are not tracked, so the CLI and workspace package sources are declared.
      'cli:build': {
        command: 'vpx crust build',
        cwd: 'apps/cli',
        cache: {
          input: [...inputs, 'apps/cli/src/**', 'packages/*/src/**', 'packages/*/package.json'],
          output: cliBuild,
        },
      },
      build: ['vp run web:build', 'vp run cli:build'],
      ci: ['vp run typecheck', 'vp run static', 'vp run test', 'vp run api:test', 'vp run build'],
      // Uncached: persistent dev, migrations, database/browser/process tests, side effects.
      'api:dev': { command: 'vpx --watch src/main.ts', cwd: 'apps/api', cache: false },
      'api:migrate': { command: 'node src/migrate.ts', cwd: 'apps/api', cache: false },
      // From the probe root with an explicit config (path anchoring); drizzle-kit is packages/db's.
      'db:generate': {
        command: 'packages/db/node_modules/.bin/drizzle-kit generate --config=packages/db/drizzle.config.ts',
        cache: false,
      },
      'api:test:runtime': {
        command: '../../with-postgres.sh vp test run --project runtime',
        cwd: 'apps/api',
        cache: false,
      },
      'api:test:runner': { command: 'vp test run --project runner', cwd: 'apps/api', cache: false },
      'cli:test:runtime': { command: 'vp test run --project runtime', cwd: 'apps/cli', cache: false },
      'cli:test:runner': { command: 'vp test run --project runner', cwd: 'apps/cli', cache: false },
      'cli:test:artifact': {
        command: 'vp test run --project artifact',
        cwd: 'apps/cli',
        dependsOn: ['cli:build'],
        cache: false,
      },
      'web:test': { command: 'vpx playwright test', cwd: 'apps/web', dependsOn: ['web:build'], cache: false },
      'side-effect': { command: 'node tooling/side-effect.mjs', cache: false },
    },
  },
});
