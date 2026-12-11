import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { mock } from 'node:test';

// Only the API subprocess sees this filesystem. Never fill the machine's real disk.
mock.module('node:fs/promises', {
  exports: {
    ...fs,
    async statfs(dir: string) {
      const free = Number(await fs.readFile(join(dir, 'free'), 'utf8'));
      return { blocks: 1000, bfree: free, bavail: free };
    },
  },
});
