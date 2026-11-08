import { defineConfig } from 'vite-plus';

// Every cached task also fingerprints the toolchain (Nix Node/pnpm) and dependency identity,
// which automatic tracking cannot see in the Nix store.
const toolchain = [
  { auto: true },
  { pattern: 'flake.lock', base: 'workspace' },
  { pattern: 'pnpm-lock.yaml', base: 'workspace' },
] as const;

// Every project spawns the Node API host and the CLI as real processes: runner tests run
// the CLI through its vpx `dev` script and plain Node, artifact tests run the `crust build`
// package copied outside the repository.
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'runtime', include: ['test/runtime/**/*.test.ts'], testTimeout: 20_000 } },
      { test: { name: 'runner', include: ['test/runner/**/*.test.ts'], testTimeout: 20_000 } },
      { test: { name: 'artifact', include: ['test/artifact/**/*.test.ts'], testTimeout: 20_000 } },
    ],
  },
  // Vite Task (`vp run <task>` here, `vp run @probe/cli#<task>` elsewhere).
  run: {
    tasks: {
      // crust build: bundle in .crust/root/bin, generated skills in .crust/root/skills and
      // .crust/artifacts/skills, manifest in .crust/manifest.json. The embedded Bun's bundler
      // reads are not tracked, so the CLI and workspace package sources are declared.
      build: {
        command: 'crust build',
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
      // Uncached: dev and the runtime/runner tests are package scripts (never cached by default).
      'test:artifact': { command: 'vp test run --project artifact', dependsOn: ['build'], cache: false },
    },
  },
});
