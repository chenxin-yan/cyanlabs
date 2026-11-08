import { defineConfig } from 'vite-plus';

// Portable tests need no database. Runtime tests run on Node against the disposable
// cluster from with-postgres.sh and share it, so their files run one at a time.
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'portable', include: ['test/portable/**/*.test.ts'] } },
      {
        test: {
          name: 'runtime',
          include: ['test/runtime/**/*.test.ts'],
          fileParallelism: false,
          testTimeout: 20_000,
        },
      },
    ],
  },
});
