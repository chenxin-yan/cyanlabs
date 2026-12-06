import { expect, it } from 'vite-plus/test';
import { startHost } from '../../../../tooling/testing.ts';

it('the host listens locally, finishes an in-flight request on SIGTERM, then exits 130', async () => {
  const host = await startHost('test/runtime/slow-host.ts');
  expect(new URL(host.url).hostname).toBe('127.0.0.1');
  const response = fetch(`${host.url}/slow`);
  await host.logged(/SLOW_STARTED/);
  host.child.kill('SIGTERM');
  expect(await (await response).text()).toBe('finished');
  expect(await host.exited).toMatchObject({ code: 130, signal: null });
});
