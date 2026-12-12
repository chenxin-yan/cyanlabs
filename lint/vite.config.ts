import { defineConfig } from 'vite-plus';

import { testTask } from '../vite.shared.ts';

export default defineConfig({
  run: { tasks: { 'test:task': testTask } },
});
