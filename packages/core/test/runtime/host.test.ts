import { expect, it } from 'vite-plus/test';

import { startHost } from '../../../../tooling/testing.ts';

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
    host.stop();
  }
});
