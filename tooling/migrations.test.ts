import { spawnSync } from 'node:child_process';

import { expect, it } from 'vite-plus/test';

it('the committed migration history matches the declared schema', () => {
  const result = spawnSync('pnpm', ['--filter', '@cyanlabs/db', 'generate', '--explain', '--output=json'], {
    encoding: 'utf8',
  });
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(JSON.parse(result.stdout), 'Run pnpm --filter @cyanlabs/db generate and review the SQL').toMatchObject({
    status: 'no_changes',
  });
});
