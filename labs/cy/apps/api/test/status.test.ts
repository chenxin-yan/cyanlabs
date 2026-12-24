import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:http';
import { text } from 'node:stream/consumers';

import { ReleaseMismatch } from '@cy/core/contracts';
import { startHost } from '@cy/testing/host';
import { startPostgres } from '@cy/testing/postgres';
import { afterAll, beforeAll, expect, it } from 'vite-plus/test';

import { readStatus } from './support/client.ts';

// The release artifact (`pnpm build`), driven over HTTP through the shared client.
const release = process.env.CY_RELEASE ?? 'dev';
const origin = 'https://cy.example.test';
const native = { 'X-Cy-Request': '1' };
const browserRead = {
  ...native,
  'Sec-Fetch-Site': 'same-origin',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Dest': 'empty',
};
const browser = { ...browserRead, Origin: origin };
let api: ReturnType<typeof startHost>;
let pg: ReturnType<typeof startPostgres>;
beforeAll(async () => {
  pg = startPostgres();
  // The source runner and the packaged server must see the same migration history.
  execFileSync('node_modules/.bin/vpx', ['src/migrate.ts'], { env: pg.env, timeout: 10_000 });
  api = startHost('dist/main.mjs', { ...pg.env, CY_ORIGIN: origin });
  await api.url;
});
afterAll(async () => {
  try {
    await api?.stop();
  } finally {
    pg?.cleanup();
  }
});

// Node fetch adds Sec-Fetch-Mode even for native requests. Send exactly the headers under test.
async function send(headers: Record<string, string>, method = 'GET', path = '/api/status', host = api) {
  const url = (await host.url) + path;
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    request(url, { headers, method }, resolve).on('error', reject).end();
  });
  const body = await text(response);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['access-control-allow-origin']).toBeUndefined();
  return { status: response.statusCode, body };
}

it.each([native, browserRead, browser, { ...browser, 'Sec-Fetch-Mode': 'same-origin' }])('admits %j', async headers => {
  const answer = await send(headers);
  expect(answer.status).toBe(200);
  expect(JSON.parse(answer.body)).toMatchObject({ release, clientRelease: null });
});

it.each([
  {},
  { 'X-Cy-Request': '0' },
  { ...browser, 'X-Cy-Request': '0' },
  { ...browser, 'X-Cy-Request': '1, 1' },
  { ...browser, Origin: 'null' },
  { ...browser, Origin: origin + '/' },
  { ...browser, Origin: 'https://other.test', Host: 'other.test', 'X-Forwarded-Host': 'other.test' },
  { ...native, Origin: origin },
  { ...native, 'Sec-Fetch-Mode': 'cors' },
  { ...native, 'Sec-Fetch-User': '?1' },
  { ...browserRead, 'Sec-Fetch-Site': 'same-site' },
  { ...browserRead, 'Sec-Fetch-Site': 'cross-site' },
  { ...browserRead, 'X-Cy-Request': '0' },
  { ...native, Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
  { ...browser, 'Sec-Fetch-Site': 'same-site' },
  { ...browser, 'Sec-Fetch-Site': 'cross-site' },
  { ...browser, 'Sec-Fetch-Mode': 'navigate' },
  { ...browser, 'Sec-Fetch-Dest': 'document' },
])('refuses unsafe headers %j', async headers => {
  expect((await send(headers)).status).toBe(403);
});

it('rejects preflight, undeclared methods (including implicit HEAD) and overrides', async () => {
  const preflight = {
    ...browser,
    'Access-Control-Request-Method': 'GET',
    'Access-Control-Request-Headers': 'X-Cy-Request',
  };
  for (const method of ['OPTIONS', 'POST', 'PUT', 'HEAD']) {
    expect((await send(method === 'OPTIONS' ? preflight : native, method)).status).toBeGreaterThanOrEqual(400);
  }
  expect((await send(browserRead, 'POST')).status).toBe(403);
  expect((await send({ ...native, 'X-HTTP-Method-Override': 'POST' })).status).toBe(400);
  expect((await send(native, 'GET', '/api/status?_method=DELETE')).status).toBe(400);
});

it.each(['application/json', 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data'])(
  'refuses undeclared content type %s on a bodyless read',
  async type => {
    expect((await send({ ...native, 'Content-Type': type })).status).toBe(415);
  },
);

it('checks releases before routing and exempts only status, not admission', async () => {
  const clientRelease = `old-${release}`;
  const mismatch = { ...native, 'X-Cy-Release': clientRelease };
  const path = '/api/status/other';
  expect((await send({ ...native, 'X-Cy-Release': release }, 'GET', path)).status).toBe(404);
  const refused = await send(mismatch, 'GET', path);
  expect(refused.status).toBe(409);
  expect(JSON.parse(refused.body)).toEqual({ _tag: 'ReleaseMismatch', release, clientRelease });
  expect((await send(mismatch, 'POST')).status).toBe(409);
  expect((await send({ 'X-Cy-Release': clientRelease })).status).toBe(403);
  const answer = await send(mismatch, 'GET', '/api/status?probe=1');
  expect(answer.status).toBe(200);
  expect(JSON.parse(answer.body)).toMatchObject({ release, clientRelease, database: { available: true } });
});

it('only routes the exact path exempted by the release check', async () => {
  for (const path of ['/api/status/', '/api//status', '/API/status']) {
    expect((await send(native, 'GET', path)).status).toBe(404);
    expect((await send({ ...native, 'X-Cy-Release': `old-${release}` }, 'GET', path)).status).toBe(409);
  }
});

it('defaults the origin to the actual bound loopback port', async () => {
  const local = startHost('dist/main.mjs', pg.env);
  try {
    expect((await send({ ...browser, Origin: await local.url }, 'GET', '/api/status', local)).status).toBe(200);
    expect((await send(browser, 'GET', '/api/status', local)).status).toBe(403);
  } finally {
    await local.stop();
  }
});

it('rejects a non-origin CY_ORIGIN at startup', () => {
  const result = spawnSync(process.execPath, ['dist/main.mjs'], {
    env: { ...pg.env, PORT: '0', CY_ORIGIN: origin + '/path' },
    encoding: 'utf8',
    timeout: 5000,
  });
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).toContain('CY_ORIGIN');
});

it('decodes a mismatch on a retired API path as a typed client error', async () => {
  await expect(readStatus((await api.url) + '/retired', 'old-' + release)).rejects.toBeInstanceOf(ReleaseMismatch);
});

it('reports the release, verified schema and live database and disk health', async () => {
  const answer = await readStatus(await api.url);
  expect(answer).toEqual({
    release,
    clientRelease: release,
    database: { available: true, schemaVersion: readdirSync('dist/migrations').sort().at(-1) },
    disk: { usedPercent: expect.any(Number), limitPercent: 85 },
    backup: { latestRun: null, lastSuccess: null },
  });
});

it('reports a stale backup over HTTP even after a successful integrity check', async () => {
  const seed = `INSERT INTO backup_runs (kind, finished_at, succeeded, release, schema_version) VALUES
    ('backup', now() - interval '25 hours', true, 'fixture', 'fixture'),
    ('weekly', now(), true, 'fixture', 'fixture')`;
  execFileSync('psql', ['-X', '-h', pg.env.CY_POSTGRES_SOCKET, '-d', 'cy', '-c', seed], { env: pg.env });
  const answer = await readStatus(await api.url);
  expect(answer.backup.latestRun).toMatchObject({ kind: 'weekly', succeeded: true });
  expect(answer.backup.lastSuccess?.ageSeconds).toBeGreaterThanOrEqual(25 * 3600);
});

it('SIGTERM stops the API with exit status 130', async () => {
  api.child.kill('SIGTERM');
  expect(await api.exited).toMatchObject({ code: 130, signal: null });
});
