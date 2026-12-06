import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: { include: ['test/runtime/**/*.test.ts'], testTimeout: 20_000 },
});
