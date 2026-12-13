import { readdirSync } from 'node:fs';

import { expect, it } from 'vite-plus/test';

// README "Versions and runtime": two installed copies would be two runtimes with separate services.
it('exactly one copy of Effect is installed', () => {
  expect(readdirSync('node_modules/.pnpm').filter(name => name.startsWith('effect@'))).toHaveLength(1);
});
