import { release } from '@cyanlabs/core';
import { defineConfig } from 'vite-plus';

import { packageTests, testTask, toolchain } from '../../vite.shared.ts';
import manifest from './package.json' with { type: 'json' };

export default defineConfig({
  // Release artifact for plain Node. Workspace packages are devDependencies and get inlined; npm
  // dependencies stay external, so a production install needs exactly `dependencies`.
  pack: {
    entry: ['src/main.ts', 'src/migrate.ts', 'src/backup.ts'],
    copy: '../../packages/db/migrations',
    platform: 'node',
    deps: { onlyImport: Object.keys(manifest.dependencies) },
    env: { CY_RELEASE: release },
  },
  test: packageTests,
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
