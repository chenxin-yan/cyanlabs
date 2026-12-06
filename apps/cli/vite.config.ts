import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: { include: ['test/runtime/**/*.test.ts'], testTimeout: 20_000 },
  run: {
    tasks: {
      // crust build: the bundle in .crust/root/bin and the generated skills in .crust/root/skills.
      // Crust's embedded Bun reads files untracked, so the sources it bundles are declared.
      build: {
        command: 'crust build',
        cache: {
          env: ['PUBLIC_CY_RELEASE'],
          input: [
            { auto: true },
            { pattern: 'flake.lock', base: 'workspace' },
            { pattern: 'pnpm-lock.yaml', base: 'workspace' },
            'src/**',
            { pattern: 'packages/*/src/**', base: 'workspace' },
            { pattern: 'packages/*/package.json', base: 'workspace' },
            '!.crust/**',
          ],
          output: ['.crust/**'],
        },
      },
      // Runs the packaged `cy` against the built API as processes, so it is never cached.
      'test:runtime': { command: 'vp test run', dependsOn: ['build', '@cy/api#build'], cache: false },
    },
  },
});
