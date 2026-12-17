import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

import { makeClient } from '@cyanlabs/cy-api-client';
import { startHost } from '@cyanlabs/cy-testing/host';
import { startPostgres } from '@cyanlabs/cy-testing/postgres';
import { Effect } from 'effect';
import { afterAll, beforeAll, expect, it } from 'vite-plus/test';

// The release artifact (`pnpm build`), driven over HTTP through the shared client.
let api: ReturnType<typeof startHost>;
let pg: ReturnType<typeof startPostgres>;
beforeAll(async () => {
  pg = startPostgres();
  // The source runner and the packaged server must see the same migration history.
  execFileSync('node_modules/.bin/vpx', ['src/migrate.ts'], { env: pg.env, timeout: 10_000 });
  api = startHost('dist/main.mjs', pg.env);
  await api.url;
});
afterAll(async () => {
  try {
    await api?.stop();
  } finally {
    pg?.cleanup();
  }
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
    latestRun: null,
    lastGoodBackup: null,
    schemaVersion: readdirSync('dist/migrations').sort().at(-1),
    diskUsedPercent: expect.any(Number),
    diskLimitPercent: 85,
  });
});

it('reports a stale backup over HTTP even after a successful integrity check', async () => {
  const seed = `INSERT INTO backup_runs (kind, finished_at, succeeded, release, schema_version) VALUES
    ('backup', now() - interval '25 hours', true, 'fixture', 'fixture'),
    ('weekly', now(), true, 'fixture', 'fixture')`;
  execFileSync('psql', ['-X', '-h', pg.env.CY_POSTGRES_SOCKET, '-d', 'cy', '-c', seed], { env: pg.env });
  const answer = await status();
  expect(answer.latestRun).toMatchObject({ kind: 'weekly', succeeded: true });
  expect(answer.lastGoodBackup?.ageSeconds).toBeGreaterThanOrEqual(25 * 3600);
});

it('SIGTERM stops the API with exit status 130', async () => {
  api.child.kill('SIGTERM');
  expect(await api.exited).toMatchObject({ code: 130, signal: null });
});
