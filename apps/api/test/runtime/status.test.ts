import { beforeAll, expect, it } from 'vite-plus/test';
import { Effect } from 'effect';
import { makeClient } from '@cy/api-client';
import { startHost } from '../../../../tooling/testing.ts';

// The release artifact (`vp run build`), driven over HTTP through the shared client.
let api: Awaited<ReturnType<typeof startHost>>;
beforeAll(async () => {
  api = await startHost('dist/main.mjs');
});

it('status reports the release the API was built as', async () => {
  const status = await Effect.runPromise(Effect.flatMap(makeClient(api.url), client => client.status.get()));
  expect(status).toEqual({ release: process.env.PUBLIC_CY_RELEASE ?? 'dev' });
});

it('SIGTERM stops the API with exit status 130', async () => {
  api.child.kill('SIGTERM');
  expect(await api.exited).toMatchObject({ code: 130, signal: null });
});
