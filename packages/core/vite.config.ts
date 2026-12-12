import { defineConfig } from 'vite-plus';

import { runtimeTests, testTask } from '../../vite.shared.ts';

export default defineConfig({
  test: runtimeTests,
  run: { tasks: { 'test:task': testTask } },
});
