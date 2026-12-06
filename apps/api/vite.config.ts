import { defineConfig } from 'vite-plus';

export default defineConfig({
  // Release artifact for plain Node. Workspace packages are devDependencies and get inlined; npm
  // dependencies stay external, so a production install needs exactly `dependencies`.
  pack: {
    entry: ['src/main.ts'],
    platform: 'node',
    deps: { onlyImport: ['@effect/platform-node', 'effect'] },
    env: { PUBLIC_CY_RELEASE: process.env.PUBLIC_CY_RELEASE ?? 'dev' },
  },
  test: { include: ['test/runtime/**/*.test.ts'], testTimeout: 20_000 },
  run: {
    tasks: {
      build: {
        command: 'vp pack',
        cache: {
          env: ['PUBLIC_CY_RELEASE'],
          // The toolchain and dependency identity are in the Nix store, where tracking cannot see.
          input: [
            { auto: true },
            { pattern: 'flake.lock', base: 'workspace' },
            { pattern: 'pnpm-lock.yaml', base: 'workspace' },
            '!dist/**',
          ],
          output: ['dist/**'],
        },
      },
      // Drives the built API as a process, so it is never cached.
      'test:runtime': { command: 'vp test run', dependsOn: ['build'], cache: false },
    },
  },
});
