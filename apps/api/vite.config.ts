import { release } from '@cyanlabs/core';
import { defineConfig } from 'vite-plus';

import { runtimeTests, testTask, toolchain } from '../../vite.shared.ts';

export default defineConfig({
  // Release artifact for plain Node. Workspace packages are devDependencies and get inlined; npm
  // dependencies stay external, so a production install needs exactly `dependencies`.
  pack: {
    entry: ['src/main.ts', 'src/migrate.ts', 'src/backup.ts'],
    copy: '../../packages/db/migrations',
    platform: 'node',
    deps: { onlyImport: ['@effect/platform-node', '@effect/sql-pg', 'drizzle-orm', 'effect'] },
    env: { CY_RELEASE: release },
  },
  test: runtimeTests,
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
      'test:task': { ...testTask, dependsOn: ['build:task'] },
    },
  },
});
