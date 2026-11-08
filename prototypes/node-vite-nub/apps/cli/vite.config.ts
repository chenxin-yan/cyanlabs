import { defineConfig } from 'vite-plus';

// Runtime only: spawns the Node API host and the CLI as real processes.
export default defineConfig({
  test: {
    projects: [{ test: { name: 'runtime', include: ['test/runtime/**/*.test.ts'], testTimeout: 20_000 } }],
  },
});
