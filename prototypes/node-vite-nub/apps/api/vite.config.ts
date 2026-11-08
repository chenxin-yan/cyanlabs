import { defineConfig } from 'vite-plus';

// Every cached task also fingerprints the toolchain (Nix Node/pnpm) and dependency identity,
// which automatic tracking cannot see in the Nix store.
const toolchain = [
  { auto: true },
  { pattern: 'flake.lock', base: 'workspace' },
  { pattern: 'pnpm-lock.yaml', base: 'workspace' },
] as const;

export default defineConfig({
  // Release artifact (`vp run build`): ESM for plain Node. Workspace packages are devDependencies
  // and get inlined; npm dependencies stay external, so `pnpm deploy --prod` installs exactly
  // `dependencies`. The release step ships the Module migration history next to migrate.mjs.
  pack: {
    entry: ['src/main.ts', 'src/migrate.ts'],
    platform: 'node',
    deps: {
      onlyImport: ['@effect/platform-node', '@effect/sql-pg', 'drizzle-orm', 'effect'],
    },
    copy: '../../packages/db/migrations',
  },
  // Portable tests need no database. Runtime tests run on Node against the disposable
  // cluster from with-postgres.sh and share it, so their files run one at a time. Runner
  // tests start vpx/node processes and edit watched sources, so they also run serially.
  // Artifact tests deploy dist and run it from a copy outside the repository.
  test: {
    projects: [
      { test: { name: 'portable', include: ['test/portable/**/*.test.ts'] } },
      {
        test: {
          name: 'runtime',
          include: ['test/runtime/**/*.test.ts'],
          fileParallelism: false,
          testTimeout: 20_000,
        },
      },
      { test: { name: 'runner', include: ['test/runner/**/*.test.ts'], fileParallelism: false, testTimeout: 60_000 } },
      { test: { name: 'artifact', include: ['test/artifact/**/*.test.ts'], testTimeout: 60_000 } },
    ],
  },
  // Vite Task (`vp run <task>` here, `vp run @probe/api#<task>` elsewhere).
  run: {
    tasks: {
      test: { command: 'vp test run --project portable', cache: { input: [...toolchain], output: [] } },
      build: { command: 'vp pack', cache: { input: [...toolchain, '!dist/**'], output: ['dist/**'] } },
      // Uncached deployment and process test; dev, migrate and the runtime/runner tests are
      // package scripts, which Vite Task never caches by default.
      'test:artifact': {
        command: '../../with-postgres.sh vp test run --project artifact',
        dependsOn: ['build'],
        cache: false,
      },
    },
  },
});
