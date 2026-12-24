import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { startPostgres } from '@cy/testing/postgres';
import { afterEach, beforeEach, expect, it } from 'vite-plus/test';

let pg: ReturnType<typeof startPostgres>;
beforeEach(() => {
  pg = startPostgres();
  const dir = pg.env.CY_STATE_DIR;
  cpSync('dist', dir + '/dist', { recursive: true });
  symlinkSync(resolve('node_modules'), dir + '/node_modules', 'dir');
  addMigration('20990101000000_next', 'CREATE TABLE probe AS SELECT * FROM backup_runs;');
});
afterEach(() => pg?.cleanup());

function addMigration(name: string, sql: string) {
  const folder = pg.env.CY_STATE_DIR + '/dist/migrations/' + name;
  mkdirSync(folder);
  writeFileSync(folder + '/migration.sql', sql);
}

it('enforces backup kinds even in raw SQL', () => {
  const { env } = pg;
  execFileSync(process.execPath, ['dist/migrate.mjs'], { env });
  const sql = (statement: string) =>
    spawnSync('psql', ['-XAtw', '-v', 'ON_ERROR_STOP=1', '-h', env.CY_POSTGRES_SOCKET, '-d', 'cy', '-c', statement], {
      env,
      encoding: 'utf8',
    });
  const insert = 'INSERT INTO backup_runs (kind, finished_at, succeeded, release, schema_version) VALUES';
  const valid = sql(`${insert}
    ('backup', now(), true, 'fixture', 'fixture'),
    ('weekly', now(), true, 'fixture', 'fixture'),
    ('monthly', now(), false, 'fixture', 'fixture')`);
  expect(valid.status, valid.stderr).toBe(0);
  const rejected = sql(`${insert} ('unknown', now(), true, 'fixture', 'fixture')`);
  expect(rejected.status).not.toBe(0);
  expect(rejected.stderr).toContain('backup_runs_kind_check');
});

it.each(['empty', 'migrated'])('rolls back every pending migration on a previously %s database', state => {
  const { env } = pg;
  const dir = env.CY_STATE_DIR;
  if (state === 'migrated') {
    execFileSync(process.execPath, ['dist/migrate.mjs'], { env });
  }
  addMigration('20990102000000_failure', 'SELECT 1 / 0;');
  const dump = () =>
    execFileSync('pg_dump', ['-h', dir, '-s', '--restrict-key=fixture', 'cy'], { env, encoding: 'utf8' });
  const before = dump();
  const failed = spawnSync(process.execPath, [dir + '/dist/migrate.mjs'], { env, encoding: 'utf8' });
  expect(failed.status).toBe(1);
  expect(failed.stderr).toContain('SELECT 1 / 0');
  expect(dump()).toBe(before);
  execFileSync(process.execPath, ['dist/migrate.mjs'], { env });
});

it('checks a release against the database without applying its pending migration', () => {
  const { env } = pg;
  execFileSync(process.execPath, ['dist/migrate.mjs'], { env });
  const check = (entry: string) => spawnSync(process.execPath, [entry, '--check'], { env, encoding: 'utf8' });
  const pending = check(env.CY_STATE_DIR + '/dist/migrate.mjs');
  expect(pending.status).toBe(1);
  expect(pending.stderr).toContain('Schema mismatch');
  expect(check('dist/migrate.mjs').status).toBe(0);
});

it('refuses older and newer schemas before listening', () => {
  const env = { ...pg.env, PORT: '0' };
  function refuses(file: string) {
    const api = spawnSync(process.execPath, [file], { env, encoding: 'utf8', timeout: 5000 });
    expect(api.stdout + api.stderr).not.toContain('Listening on');
    expect(api.status).toBe(1);
    expect(api.stdout + api.stderr).toContain('Schema mismatch');
  }
  execFileSync(process.execPath, ['dist/migrate.mjs'], { env });
  refuses(env.CY_STATE_DIR + '/dist/main.mjs');
  execFileSync(process.execPath, [env.CY_STATE_DIR + '/dist/migrate.mjs'], { env });
  refuses('dist/main.mjs');
});
