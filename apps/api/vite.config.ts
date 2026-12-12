import { defineConfig } from 'vite-plus';

import { toolchain } from '../../tooling/task-inputs.ts';

export default defineConfig({
  // Release artifact for plain Node. Workspace packages are devDependencies and get inlined; npm
  // dependencies stay external, so a production install needs exactly `dependencies`.
  pack: {
    entry: ['src/main.ts', 'src/migrate.ts', 'src/backup.ts'],
    copy: '../../packages/db/migrations',
    platform: 'node',
    deps: { onlyImport: ['@effect/platform-node', '@effect/sql-pg', 'drizzle-orm', 'effect'] },
    env: { CY_RELEASE: process.env.CY_RELEASE ?? 'dev' },
  },
  test: { include: ['test/runtime/**/*.test.ts'], testTimeout: 20_000 },
  run: {
    tasks: {
      'build:task': {
        command: 'vp pack',
        cache: {
          env: ['CY_RELEASE'],
          input: [...toolchain, { pattern: 'packages/db/migrations/**', base: 'workspace' }, '!dist/**'],
          output: ['dist/**'],
        },
      },
      // Drives the built API as a process, so it is never cached.
      'test:runtime': { command: 'vp test run', dependsOn: ['build:task'], cache: false },
    },
  },
});
