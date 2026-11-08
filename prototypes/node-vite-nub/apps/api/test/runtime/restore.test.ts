import { expect, it } from 'vite-plus/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { url } from '../../src/db.ts';

// Nix postgresql_18 client tools against the disposable cluster only (db.ts guards url).
const restoreUrl = Object.assign(new URL(url), { pathname: '/os_stack_restore' }).href;
const psql = (target: string, query: string) =>
  execFileSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-Atc', query, target], { encoding: 'utf8' });
const snapshot = (target: string) =>
  psql(
    target,
    'select row_to_json(r) from probe_records r order by id; select row_to_json(m) from drizzle.__drizzle_migrations m order by id;',
  );

it('pg_dump/pg_restore round-trips rows and migration history', () => {
  const out = execFileSync(process.execPath, ['src/migrate.ts'], { encoding: 'utf8' });
  expect(out).toContain('MIGRATIONS_OK_RELEASE_MAY_CONTINUE');
  psql(
    url,
    `insert into probe_records (id, title, optional, at, data, tags) values (7, 'restore', null, '2026-01-02T03:04:05.678Z', '{"nested":["雪",null]}', '{"a,b",""}') on conflict do nothing`,
  );
  const scratch = mkdtempSync(join(tmpdir(), 'os-stack-restore-'));
  try {
    const dump = join(scratch, 'probe.dump');
    execFileSync('pg_dump', ['-Fc', '-f', dump, url]);
    psql(url, 'create database os_stack_restore');
    try {
      execFileSync('pg_restore', ['--exit-on-error', '-d', restoreUrl, dump]);
      const original = snapshot(url);
      expect(original).toContain('"title":"restore"');
      expect(original).toContain('"hash"');
      expect(snapshot(restoreUrl)).toBe(original);
    } finally {
      psql(url, 'drop database os_stack_restore');
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
