import { afterAll, beforeAll, expect, it } from 'vite-plus/test';
import { Effect } from 'effect';
import { makeClient } from '@cy/api-client';
import { startHost } from '../../../../tooling/testing.ts';

// The release artifact (`vp run build`), driven over HTTP through the shared client.
let api: ReturnType<typeof startHost>;
beforeAll(() => {
  api = startHost('dist/main.mjs');
});
afterAll(() => api.stop());

it('status reports the release the API was built as', async () => {
  const client = makeClient(await api.url);
  const status = await Effect.runPromise(Effect.flatMap(client, client => client.status.get()));
  expect(status).toEqual({ release: process.env.PUBLIC_CY_RELEASE ?? 'dev' });
});

it('SIGTERM stops the API with exit status 130', async () => {
  api.child.kill('SIGTERM');
  expect(await api.exited).toMatchObject({ code: 130, signal: null });
});
