import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { release } from '@cy/core';
import type { EffectPgDatabase } from 'drizzle-orm/effect-postgres';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { Effect, Option, Schema } from 'effect';

import { applyMigrations, migrationsFolder } from '../database/migrations.ts';
import { backupRuns } from '../database/tables.ts';
import { BackupError, backupStep, resticCommand, run } from './restic.ts';

function loadSnapshot(socket: string, database: string, restic: Effect.Success<typeof resticCommand>) {
  using scratch = mkdtempDisposableSync(join(tmpdir(), 'cy-restore-'));
  // A schema-only archive lists every dumpable object, not just Cy's tables. Large objects are data.
  const schema = join(scratch.path, 'schema');
  run('pg_dump', ['-h', socket, '-w', '-Fc', '--schema-only', '-f', schema, database]);
  const objects = run('pg_restore', ['--list', schema]);
  if (/^[0-9]+;/m.test(objects)) {
    throw new BackupError({ message: 'Restore target is not empty' });
  }
  const snapshot = Schema.Struct({
    id: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
    tags: Schema.Array(Schema.String),
  });
  // Resolve latest once. A concurrent backup must not change which archive we load after validation.
  const snapshots = Schema.decodeOption(Schema.fromJsonString(Schema.Tuple([snapshot])))(
    restic('snapshots', '--no-lock', '--json', '--host', 'cy', '--path', '/cy.dump', '--latest', '1'),
  );
  if (Option.isNone(snapshots)) {
    throw new BackupError({ message: 'Expected one latest Cy snapshot' });
  }
  const [{ id, tags }] = snapshots.value;
  if (tags.length !== 2 || !tags.includes('release:' + release)) {
    throw new BackupError({ message: 'Release mismatch: use the backup’s release' });
  }
  if (!readMigrationFiles({ migrationsFolder }).some(m => tags.includes('schema:' + m.name))) {
    throw new BackupError({ message: 'Unknown backup schema' });
  }

  const archive = join(scratch.path, 'cy.dump');
  restic('dump', '--no-lock', '--target', archive, id, '/cy.dump');
  run('pg_restore', ['-h', socket, '-w', '-d', database, '--single-transaction', '--no-owner', '--no-acl', archive]);
}

export const restore = Effect.fn('restore')(function* (db: EffectPgDatabase, socket: string, database: string) {
  const blobs = yield* db.execute('SELECT 1 FROM pg_catalog.pg_largeobject_metadata LIMIT 1', 'objects');
  if (blobs.length) {
    return yield* new BackupError({ message: 'Restore target is not empty' });
  }
  const restic = yield* resticCommand;
  yield* backupStep(() => loadSnapshot(socket, database, restic));
  yield* applyMigrations(db);
  yield* db.select().from(backupRuns).limit(1);
});
