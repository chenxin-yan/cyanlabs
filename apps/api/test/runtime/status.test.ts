import { afterAll, beforeAll, expect, it } from 'vite-plus/test';
import { Effect } from 'effect';
import { readdirSync } from 'node:fs';
import { makeClient } from '@cyanlabs/api-client';
import { startPostgres } from '../../../../tooling/postgres.ts';
import { startHost } from '../../../../tooling/testing.ts';

// The release artifact (`vp run build`), driven over HTTP through the shared client.
let api: ReturnType<typeof startHost>;
let pg: ReturnType<typeof startPostgres>;
beforeAll(async () => {
  pg = startPostgres();
  pg.migrate();
  api = startHost('dist/main.mjs', pg.env);
  await api.url;
});
afterAll(() => {
  api?.stop();
  pg?.cleanup();
});

async function status() {
  const client = makeClient(await api.url);
  return Effect.runPromise(Effect.flatMap(client, client => client.status.get()));
}

it('reports the release, verified schema and live database and disk health', async () => {
  const answer = await status();
  expect(answer).toEqual({
    release: process.env.CY_RELEASE ?? 'dev',
    databaseUp: true,
    schemaVersion: readdirSync('dist/migrations').sort().at(-1),
    diskUsedPercent: expect.any(Number),
    diskLimitPercent: 85,
  });
});

it('SIGTERM stops the API with exit status 130', async () => {
  api.child.kill('SIGTERM');
  expect(await api.exited).toMatchObject({ code: 130, signal: null });
});
