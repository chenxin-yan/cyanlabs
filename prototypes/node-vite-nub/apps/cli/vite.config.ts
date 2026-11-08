import { defineConfig } from 'vite-plus';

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
});
