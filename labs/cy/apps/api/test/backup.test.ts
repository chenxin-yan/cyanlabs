import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { Status } from '@cy/core/contracts';
import { startHost } from '@cy/testing/host';
import { startPostgres } from '@cy/testing/postgres';
import { initRestic } from '@cy/testing/restic';
import { Schema } from 'effect';
import { afterAll, beforeAll, expect, it } from 'vite-plus/test';

let pg: ReturnType<typeof startPostgres>;
let failedSeed: ReturnType<typeof command>;
let firstBackup: ReturnType<typeof command>;
let password: string;
let repo: ReturnType<typeof initRestic>['repo'];
const release = process.env.CY_RELEASE ?? 'dev';
const schema = readdirSync('dist/migrations').sort().at(-1);

function restic(...args: Array<string>) {
  return execFileSync('restic', args, { env: { ...pg.env, ...repo }, encoding: 'utf8' });
}

beforeAll(() => {
  pg = startPostgres();
  execFileSync(process.execPath, ['dist/migrate.mjs'], { env: pg.env });
  ({ password, repo } = initRestic(pg.env.HOME));
  // Give the snapshot one real history entry; its own result is only recorded after upload.
  failedSeed = command('backup', { RESTIC_REPOSITORY: 's3:private.invalid/bucket' });
  firstBackup = command('backup');
}, 30_000);
afterAll(() => pg?.cleanup());

function command(action: string, options = {}, entry = 'dist/backup.mjs') {
  const result = spawnSync(process.execPath, [entry, action], {
    encoding: 'utf8',
    env: { ...pg.env, ...repo, ...options },
    timeout: 20_000,
  });
  expect(result.stdout + result.stderr).not.toContain(password);
  return result;
}

it('rejects missing S3 credentials without exposing the repository', () => {
  expect(failedSeed.status, failedSeed.stderr).toBe(1);
  expect(failedSeed.stderr).toContain('S3 requires AWS_SHARED_CREDENTIALS_FILE');
  expect(failedSeed.stdout + failedSeed.stderr).not.toContain('private.invalid');
});

it('backs up Postgres with the API stopped and tags the snapshot with release and schema', () => {
  expect(firstBackup.status, firstBackup.stderr).toBe(0);
  expect(JSON.parse(restic('snapshots', '--json'))).toMatchObject([
    { paths: ['/cy.dump'], tags: [`release:${release}`, `schema:${schema}`] },
  ]);
});

async function status(env = pg.env, entry = 'dist/main.mjs') {
  const api = startHost(entry, env);
  try {
    const response = await fetch((await api.url) + '/api/status');
    expect(response.status).toBe(200);
    return Schema.decodeUnknownSync(Status)(await response.json());
  } finally {
    await api.stop();
  }
}

it('keeps the last successful backup visible after a failed attempt', async () => {
  const before = await status();
  expect(before.backup).toMatchObject({ latestRun: { kind: 'backup', succeeded: true } });
  const failed = command('backup', { RESTIC_PASSWORD_FILE: pg.env.HOME + '/missing' });
  expect(failed.status).toBe(1);
  expect(failed.stderr).toContain('restic backup failed');
  expect((await status()).backup).toMatchObject({
    latestRun: { kind: 'backup', succeeded: false },
    lastSuccess: { finishedAt: before.backup.latestRun?.finishedAt, ageSeconds: expect.any(Number) },
  });
});

it('refuses a nonempty database, even when it is not a Cy database', () => {
  const target = startPostgres();
  try {
    execFileSync('psql', ['-X', '-h', target.env.HOME, '-d', 'cy', '-c', 'CREATE TABLE unrelated (id int)'], {
      env: target.env,
    });
    expect(command('restore', target.env)).toMatchObject({ status: 1, stderr: expect.stringContaining('not empty') });
  } finally {
    target.cleanup();
  }
});

it('refuses another release before loading, then restores the original history and migrates forward', async () => {
  const target = startPostgres();
  const dir = target.env.HOME;
  try {
    restic('tag', '--set', 'release:newer-' + release, '--set', 'schema:' + schema, 'latest');
    try {
      const wrong = command('restore', target.env);
      expect(wrong.status).toBe(1);
      expect(wrong.stderr).toContain('Release mismatch');
    } finally {
      restic('tag', '--set', 'release:' + release, '--set', 'schema:' + schema, 'latest');
    }
    cpSync('dist', dir + '/dist', { recursive: true });
    symlinkSync(resolve('node_modules'), dir + '/node_modules', 'dir');
    const next = '20990101000000_upgrade';
    const folder = dir + '/dist/migrations/' + next;
    mkdirSync(folder);
    writeFileSync(folder + '/migration.sql', 'CREATE TABLE probe (id int);');
    const before = await status();
    const refused = command('backup', {}, dir + '/dist/backup.mjs');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('Schema mismatch');
    expect((await status()).backup.latestRun).toEqual(before.backup.latestRun);
    const restored = command('restore', target.env, dir + '/dist/backup.mjs');
    expect(restored.status, restored.stderr).toBe(0);
    expect(await status(target.env, dir + '/dist/main.mjs')).toMatchObject({
      database: { schemaVersion: next },
      backup: { latestRun: { kind: 'backup', succeeded: false }, lastSuccess: null },
    });
  } finally {
    target.cleanup();
  }
}, 40_000);

function databases() {
  return execFileSync(
    'psql',
    ['-XAt', '-h', pg.env.CY_POSTGRES_SOCKET, '-d', 'cy', '-c', 'SELECT datname FROM pg_database ORDER BY datname'],
    { env: pg.env, encoding: 'utf8' },
  );
}

it.each(['weekly', 'monthly'])('records the %s check without treating it as a fresh backup', async action => {
  const originalDatabases = databases();
  const before = await status();
  const checked = command(action);
  expect(checked.status, checked.stderr).toBe(0);
  expect(databases()).toBe(originalDatabases);
  expect((await status()).backup).toMatchObject({
    latestRun: { kind: action, succeeded: true },
    lastSuccess: { finishedAt: before.backup.lastSuccess?.finishedAt },
  });
  expect(command(action, { RESTIC_PASSWORD_FILE: pg.env.HOME + '/missing' }).status).toBe(1);
  expect((await status()).backup).toMatchObject({ latestRun: { kind: action, succeeded: false } });
  expect(databases()).toBe(originalDatabases);
});
