import { defineConfig } from 'vite-plus';

import { toolchain } from '../../tooling/task-inputs.ts';

export default defineConfig({
  test: { include: ['test/runtime/**/*.test.ts'], testTimeout: 20_000 },
  run: {
    tasks: {
      // crust build: the bundle in .crust/root/bin and the generated skills in .crust/root/skills.
      // The release is part of the command, so the bundle and the skills are built as the same one
      // and a new release is a new cache entry. Crust's embedded Bun reads files untracked, so the
      // sources it bundles are declared.
      'build:task': {
        command: `crust build --define process.env.CY_RELEASE=${process.env.CY_RELEASE ?? 'dev'}`,
        cache: {
          input: [
            ...toolchain,
            'src/**',
            { pattern: 'packages/*/src/**', base: 'workspace' },
            { pattern: 'packages/*/package.json', base: 'workspace' },
            '!.crust/**',
          ],
          output: ['.crust/**'],
        },
      },
      // Runs the packaged `cy` against the built API as processes, so it is never cached.
      'test:runtime': { command: 'vp test run', dependsOn: ['build:task', '@cyanlabs/api#build:task'], cache: false },
    },
  },
});
