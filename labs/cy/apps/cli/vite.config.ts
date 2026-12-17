import { release } from '@cyanlabs/cy-core';
import { defineConfig } from 'vite-plus';

import { toolchain } from '../../../../vite.shared.ts';
import { packageTests, testTask } from '../../vite.shared.ts';

export default defineConfig({
  test: packageTests,
  run: {
    tasks: {
      // crust build: the bundle in .crust/root/bin and the generated skills in .crust/root/skills.
      // The release is part of the command, so the bundle and the skills are built as the same one
      // and a new release is a new cache entry. Crust's embedded Bun reads files untracked, so the
      // sources it bundles are declared.
      'build:task': {
        command: `crust build --define process.env.CY_RELEASE=${release}`,
        cache: {
          input: [
            ...toolchain,
            'src/**',
            { pattern: 'labs/cy/packages/*/src/**', base: 'workspace' },
            { pattern: 'labs/cy/packages/*/package.json', base: 'workspace' },
            '!.crust/**',
          ],
          output: ['.crust/**'],
        },
      },
      'test:task': { ...testTask, dependsOn: ['build:task', '@cyanlabs/cy-api#build:task'] },
    },
  },
});
