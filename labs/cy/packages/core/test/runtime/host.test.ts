import { spawnSync } from 'node:child_process';

import { startHost } from '@cyanlabs/cy-testing/host';
import { expect, it } from 'vite-plus/test';

it.each(['-1', '65536'])('rejects PORT=%s as invalid configuration before binding', port => {
  const host = spawnSync(process.execPath, ['test/runtime/slow-host.ts'], {
    env: { PATH: process.env.PATH, PORT: port },
    encoding: 'utf8',
    timeout: 5000,
  });
  expect(host.status).toBe(1);
  expect(host.stdout + host.stderr).toContain('PORT');
});

it('the host listens locally, finishes an in-flight request on SIGTERM, then exits 130', async () => {
  const host = startHost('test/runtime/slow-host.ts');
  try {
    const url = await host.url;
    expect(new URL(url).hostname).toBe('127.0.0.1');
    const response = fetch(`${url}/slow`);
    await host.logged(/SLOW_STARTED/);
    host.child.kill('SIGTERM');
    expect(await (await response).text()).toBe('finished');
    expect(await host.exited).toMatchObject({ code: 130, signal: null });
  } finally {
    await host.stop();
  }
});
