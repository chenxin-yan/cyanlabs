import { defineConfig } from 'vite-plus';

import { packageTests, testTask } from '../../vite.shared.ts';

export default defineConfig({
  test: packageTests,
  run: { tasks: { 'test:task': testTask } },
});
