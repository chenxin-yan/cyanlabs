import { spawnSync } from 'node:child_process';

import { startHost } from '@cy/testing/host';
import { expect, it } from 'vite-plus/test';

it.each(['-1', '65536'])('rejects PORT=%s as invalid configuration before binding', port => {
  const host = spawnSync(process.execPath, ['test/fixtures/slow-host.ts'], {
    env: { PATH: process.env.PATH, PORT: port },
    encoding: 'utf8',
    timeout: 5000,
  });
  expect(host.status).toBe(1);
  expect(host.stdout + host.stderr).toContain('PORT');
});

it('admits only declared JSON writes from matching releases and drains on SIGTERM', async () => {
  const host = startHost('test/fixtures/slow-host.ts', { CY_RELEASE: 'fixture' });
  try {
    const url = await host.url;
    expect(new URL(url).hostname).toBe('127.0.0.1');
    function write(release: string, type: string) {
      return fetch(`${url}/slow`, {
        method: 'POST',
        headers: {
          'X-Cy-Request': '1',
          'X-Cy-Release': release,
          'Content-Type': type,
          Origin: url,
          'Sec-Fetch-Site': 'same-origin',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Dest': 'empty',
        },
        body: JSON.stringify({ value: 1 }),
      });
    }
    expect((await write('other', 'application/json')).status).toBe(409);
    expect((await write('fixture', 'text/plain')).status).toBe(415);
    const response = write('fixture', 'application/json; charset=utf-8');
    await host.logged(/SLOW_STARTED/);
    host.child.kill('SIGTERM');
    expect(await (await response).json()).toBe(1);
    expect(await host.exited).toMatchObject({ code: 130, signal: null });
  } finally {
    await host.stop();
  }
});
