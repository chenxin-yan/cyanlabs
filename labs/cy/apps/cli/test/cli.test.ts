import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { RequestListener } from 'node:http';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { startHost } from '@cy/testing/host';
import { startPostgres } from '@cy/testing/postgres';
import { initRestic } from '@cy/testing/restic';
import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

// The packaged `cy` (`.crust/root` from `pnpm build`), copied outside the repository and run as
// a real program on plain Node against the built API. HOME and the configuration directory are
// scratch, so no real configuration or agent setup is read or written.
const scratch = mkdtempSync(join(tmpdir(), 'cy-cli-'));
const bin = join(scratch, 'cy/bin/cy.js');
const env = { PATH: process.env.PATH, HOME: join(scratch, 'home'), XDG_CONFIG_HOME: join(scratch, 'config') };
const release = process.env.CY_RELEASE ?? 'dev';
const schemaVersion = readdirSync('../api/dist/migrations').sort().at(-1);
const healthy = {
  release,
  clientRelease: release,
  database: { available: true, schemaVersion },
  disk: { usedPercent: 85, limitPercent: 85 },
};

function skill(file: string) {
  return readFileSync(join(scratch, 'cy/skills/cy', file), 'utf8');
}

// Standard input stays open and nothing answers it, so a command that asked for input would hang
// until it is killed.
async function cy(args: Array<string>, extra: Record<string, string> = {}) {
  const child = spawn(process.execPath, [bin, ...args], { cwd: scratch, env: { ...env, ...extra }, timeout: 10_000 });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => (stdout += chunk));
  child.stderr.on('data', chunk => (stderr += chunk));
  const [status] = await once(child, 'close');
  return { status, stdout, stderr };
}
// A local address where something answers `body` to every request or, without one, nothing listens.
async function listen(body?: string | RequestListener) {
  const server = createServer(
    typeof body === 'function'
      ? body
      : (_, response) => response.setHeader('content-type', 'application/json').end(body),
  );
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Expected a TCP listener');
  }
  const url = `http://127.0.0.1:${address.port}`;
  if (body === undefined) {
    server.close();
  }
  return { url, close: () => server.close() };
}

beforeAll(() => {
  cpSync('.crust/root', join(scratch, 'cy'), { recursive: true });
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const it = test.extend<{ $file: { pg: ReturnType<typeof startPostgres>; apiUrl: string } }>({
  pg: [
    async ({}, run) => {
      const pg = startPostgres();
      try {
        await run(pg);
      } finally {
        pg.cleanup();
      }
    },
    { scope: 'file' },
  ],
  apiUrl: [
    async ({ pg }, run) => {
      execFileSync(process.execPath, ['../api/dist/migrate.mjs'], { env: pg.env });
      const { repo } = initRestic(pg.env.HOME);
      execFileSync(process.execPath, ['../api/dist/backup.mjs', 'backup'], { env: { ...pg.env, ...repo } });
      writeFileSync(join(pg.env.CY_STATE_DIR, 'free'), '150');
      const api = startHost('../api/dist/main.mjs', pg.env, [
        '--experimental-test-module-mocks',
        '--import=./test/fixtures/disk.ts',
      ]);
      try {
        await run(await api.url);
      } finally {
        await api.stop();
      }
    },
    { scope: 'file' },
  ],
});

it('status --json prints the answer as one line of JSON on standard output and nothing else', async ({ apiUrl }) => {
  const answer = await cy(['status', '--json'], { CY_SERVER: apiUrl });
  expect(answer).toMatchObject({ status: 0, stderr: '', stdout: /^[^\n]+\n$/ });
  expect(JSON.parse(answer.stdout)).toEqual({
    ...healthy,
    backup: {
      latestRun: { kind: 'backup', succeeded: true, finishedAt: expect.any(String) },
      lastSuccess: { finishedAt: expect.any(String), ageSeconds: expect.any(Number) },
    },
  });
});

it('status reports health and succeeds at exactly 85% disk use', async ({ apiUrl }) => {
  const answer = await cy(['status'], { CY_SERVER: apiUrl });
  expect(answer).toMatchObject({ status: 0, stderr: '' });
  expect(answer.stdout.trim().split('\n')).toEqual([
    'Cy is healthy',
    '',
    '  Database   Connected',
    '  Disk       85% used',
    '  Backup     Just now',
    expect.stringMatching(/^ +Release +\S+$/),
  ]);
});

it.for([
  { reason: 'exceeds 85%', freeBlocks: '149', used: 86, warning: /disk.*86%.*85%/i },
  { reason: 'cannot be measured', freeBlocks: null, used: null, warning: /disk.*unknown/i },
])('fails with a typed warning when disk use $reason', async ({ freeBlocks, used, warning }, { pg, apiUrl }) => {
  const free = join(pg.env.CY_STATE_DIR, 'free');
  if (freeBlocks === null) {
    rmSync(free);
  } else {
    writeFileSync(free, freeBlocks);
  }
  try {
    const answer = await cy(['status', '--json'], { CY_SERVER: apiUrl });
    expect(answer).toMatchObject({ status: 1, stdout: '' });
    expect(JSON.parse(answer.stderr)).toMatchObject({
      code: 'UNHEALTHY',
      details: { ...healthy, disk: { ...healthy.disk, usedPercent: used } },
    });
    const text = await cy(['status'], { CY_SERVER: apiUrl });
    expect(text).toMatchObject({ status: 1, stdout: '', stderr: expect.stringMatching(warning) });
    expect(text.stderr).toContain(`release ${release.slice(0, 7)}`);
  } finally {
    writeFileSync(free, '150');
  }
});

it.each([
  { age: null, code: 1 },
  { age: 86_400, code: 0 },
  { age: 86_401, code: 1 },
])('checks the 24-hour backup limit at age $age seconds', async ({ age, code }) => {
  const finishedAt = '2026-12-10T12:00:00.000Z';
  const latestRun = age === null ? null : { kind: 'backup', succeeded: true, finishedAt };
  const backup = { latestRun, lastSuccess: age === null ? null : { finishedAt, ageSeconds: age } };
  const server = await listen(JSON.stringify({ ...healthy, backup }));
  try {
    const result = await cy(['status', '--json'], { CY_SERVER: server.url });
    expect(result.status).toBe(code);
    const expected = code === 0 ? { backup } : { code: 'UNHEALTHY', details: { backup } };
    expect(JSON.parse(code === 0 ? result.stdout : result.stderr)).toMatchObject(expected);
  } finally {
    server.close();
  }
});

it('warns about a failed attempt without hiding the recent backup or changing JSON', async () => {
  const body = {
    ...healthy,
    backup: {
      latestRun: { kind: 'backup', succeeded: false, finishedAt: '2026-12-10T13:00:00.000Z' },
      lastSuccess: { finishedAt: '2026-12-10T12:00:00.000Z', ageSeconds: 7200 },
    },
  };
  const server = await listen(JSON.stringify(body));
  try {
    const text = await cy(['status'], { CY_SERVER: server.url });
    expect(text.status).toBe(0);
    const version = /^[a-f0-9]{40}$/i.test(release) ? release.slice(0, 7) : release;
    expect(text.stdout).toContain(`Backup     2h ago\n  Release    ${version}\n`);
    expect(text.stdout).toContain('Warning: Latest backup attempt failed.');
    const json = await cy(['status', '--json'], { CY_SERVER: server.url });
    expect(json.stderr).toBe('');
    expect(JSON.parse(json.stdout)).toEqual(body);
  } finally {
    server.close();
  }
});

it('reports both releases and prioritizes a mismatch over unhealthy status', async () => {
  const other = `other-${release}`;
  const server = await listen(
    JSON.stringify({
      ...healthy,
      release: other,
      backup: { latestRun: null, lastSuccess: null },
    }),
  );
  try {
    const answer = await cy(['status', '--json'], { CY_SERVER: server.url });
    expect(answer).toMatchObject({ status: 1, stdout: '' });
    expect(JSON.parse(answer.stderr)).toMatchObject({
      code: 'RELEASE_MISMATCH',
      details: { clientRelease: release, release: other },
    });
    const human = await cy(['status'], { CY_SERVER: server.url });
    expect(human).toMatchObject({ status: 1, stdout: '' });
    expect(human.stderr).toContain(`CLI ${release}`);
    expect(human.stderr).toContain(`server ${other}`);
  } finally {
    server.close();
  }
});

it('reports a different release even when the server predates clientRelease', async () => {
  const other = `older-${release}`;
  const server = await listen(
    JSON.stringify({
      release: other,
      database: healthy.database,
      disk: healthy.disk,
      backup: { latestRun: null, lastSuccess: null },
    }),
  );
  try {
    const answer = await cy(['status', '--json'], { CY_SERVER: server.url });
    expect(answer).toMatchObject({ status: 1, stdout: '' });
    expect(JSON.parse(answer.stderr)).toMatchObject({
      code: 'RELEASE_MISMATCH',
      details: { clientRelease: release, release: other },
    });
  } finally {
    server.close();
  }
});

it('still rejects an incomplete status from the matching release', async () => {
  const server = await listen(JSON.stringify({ release }));
  try {
    const answer = await cy(['status', '--json'], { CY_SERVER: server.url });
    expect(answer).toMatchObject({ status: 1, stdout: '' });
    expect(JSON.parse(answer.stderr)).toMatchObject({ message: expect.stringContaining('Missing key') });
  } finally {
    server.close();
  }
});

it('reports a typed HTTP conflict as a release mismatch too', async () => {
  const other = `other-${release}`;
  const server = await listen((_, response) => {
    response.writeHead(409, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ _tag: 'ReleaseMismatch', release: other, clientRelease: release }));
  });
  try {
    const answer = await cy(['status', '--json'], { CY_SERVER: server.url });
    expect(answer).toMatchObject({ status: 1, stdout: '' });
    expect(JSON.parse(answer.stderr)).toMatchObject({
      code: 'RELEASE_MISMATCH',
      details: { release: other, clientRelease: release },
    });
  } finally {
    server.close();
  }
});

it('reports a database stall before the CLI deadline', async ({ apiUrl, pg }) => {
  const lock = spawn('psql', ['-XqAtw', '-v', 'ON_ERROR_STOP=1', '-h', pg.env.CY_POSTGRES_SOCKET, '-d', 'cy'], {
    env: pg.env,
    timeout: 10_000,
  });
  const closed = once(lock, 'close');
  try {
    lock.stdin.write('BEGIN; LOCK TABLE backup_runs IN ACCESS EXCLUSIVE MODE;\n\\echo locked\n');
    await Promise.race([once(lock.stdout, 'data'), closed]);
    const answer = await cy(['status', '--json'], { CY_SERVER: apiUrl });
    expect(answer.status).toBe(1);
    expect(JSON.parse(answer.stderr)).toMatchObject({ code: 'UNHEALTHY', details: { database: { available: false } } });
  } finally {
    lock.stdin.end();
    await closed;
  }
});

it('bounds the entire status request even when the response body stalls', async () => {
  const server = await listen((_, response) => {
    response.setHeader('content-type', 'application/json').write('{');
  });
  try {
    const answer = await cy(['status', '--json'], { CY_SERVER: server.url });
    expect(answer).toMatchObject({ status: 1, stdout: '' });
    expect(JSON.parse(answer.stderr)).toMatchObject({ code: 'TIMEOUT', message: expect.stringMatching(/timed out/i) });
  } finally {
    server.close();
  }
});

it('an unreachable server fails with a typed error and no result', async () => {
  const { url } = await listen();
  const message = `Cannot reach the Cy server at ${url}.`;
  expect(await cy(['status', '--json'], { CY_SERVER: url })).toEqual({
    status: 1,
    stdout: '',
    stderr: `${JSON.stringify({ code: 'UNREACHABLE', message })}\n`,
  });
  expect(await cy(['status'], { CY_SERVER: url })).toEqual({ status: 1, stdout: '', stderr: `Error: ${message}\n` });
});

it('the server address comes from the configuration file, and CY_SERVER overrides it', async ({ apiUrl }) => {
  const { url } = await listen();
  mkdirSync(join(scratch, 'config/cy'), { recursive: true });
  writeFileSync(join(scratch, 'config/cy/config.json'), JSON.stringify({ server: apiUrl }));
  try {
    expect(await cy(['status'])).toMatchObject({ status: 0, stdout: expect.stringContaining('Cy is healthy') });
    expect((await cy(['status'], { CY_SERVER: url })).stderr).toContain(url);
  } finally {
    rmSync(join(scratch, 'config'), { recursive: true });
  }
});

it('a missing or malformed server address is a configuration mistake, never a question', async () => {
  const missing = await cy(['status', '--json']);
  expect(missing).toMatchObject({ status: 2, stdout: '' });
  expect(JSON.parse(missing.stderr)).toMatchObject({
    code: 'VALIDATION',
    message: expect.stringContaining('--server'),
  });
  const malformed = await cy(['status', '--json'], { CY_SERVER: 'cy.example.com' });
  expect(malformed).toMatchObject({ status: 2, stdout: '' });
  expect(JSON.parse(malformed.stderr)).toMatchObject({
    code: 'PARSE',
    message: expect.stringContaining('https://cy.example.com'),
  });
});

it('the package only carries its skills: it has no command that links them and writes nothing at home', async () => {
  expect((await cy(['skills'])).status).toBe(2);
  expect(existsSync(env.HOME)).toBe(false);
});

it('the package runs outside any dependency tree and carries the skills generated for its release', async () => {
  for (let dir = scratch; dir !== dirname(dir); dir = dirname(dir)) {
    expect(existsSync(join(dir, 'node_modules')), dir).toBe(false);
  }
  // The release is a constant of the build, whatever the environment says later.
  expect((await cy(['--version'], { CY_RELEASE: 'not-this-build' })).stdout).toBe(`cy v${release}\n`);
  expect(skill('SKILL.md')).toContain(`version: "${release}"`);
  expect(skill('SKILL.md')).toContain('| `cy status` | runnable |');
  // The skill documents the result an agent gets from --json.
  expect(skill('commands/status.md')).toContain('"usedPercent"');
});

it('distinguishes a stopped database from an unreachable API', async ({ pg, apiUrl }) => {
  pg.stop();
  const answer = await cy(['status', '--json'], { CY_SERVER: apiUrl });
  expect(answer).toMatchObject({ status: 1, stdout: '' });
  expect(JSON.parse(answer.stderr)).toMatchObject({
    code: 'UNHEALTHY',
    message: expect.stringMatching(/database.*down/i),
    details: {
      ...healthy,
      database: { ...healthy.database, available: false },
      backup: { latestRun: null, lastSuccess: null },
    },
  });
});
