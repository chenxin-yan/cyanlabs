import fs from 'node:fs/promises';
import { join } from 'node:path';
import { mock } from 'node:test';

// Use Node's test-only module mock in the API subprocess: Vitest mocks don't cross process
// boundaries, and filling the real disk would put the owner's data at risk.
mock.module('node:fs/promises', {
  exports: {
    default: fs,
    ...fs,
    async statfs(dir: string) {
      const free = Number(await fs.readFile(join(dir, 'free'), 'utf8'));
      return { blocks: 1000, bfree: free, bavail: free };
    },
  },
});
