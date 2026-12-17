import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { release } from '@cyanlabs/cy-core';
import { BackupKind } from '@cyanlabs/cy-core/contracts';
import { PostgresLive, postgres, postgresSocket } from '@cyanlabs/cy-core/server';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import type { EffectPgDatabase } from 'drizzle-orm/effect-postgres';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { Config, DateTime, Effect, Exit, Option, Schema } from 'effect';

import { applyMigrations, checkSchema, migrationsFolder } from './database.ts';
import { backupRuns } from './tables.ts';

class BackupError extends Schema.TaggedError<BackupError, { readonly brand: unique symbol }>()('BackupError', {
  message: Schema.String,
}) {}

// Keep expected failures from the synchronous tools in the Effect error channel.
function backupStep<A>(step: () => A) {
  return Effect.try({
    try: step,
    catch: cause => (cause instanceof BackupError ? cause : new BackupError({ message: 'Backup operation failed' })),
  });
}

// Only pass the variables needed by the selected backend. Never print configuration values.
const resticCommand = Effect.gen(function* () {
  const repository = yield* Config.schema(
    Schema.Union([
      Schema.String.check(Schema.isStartingWith('/')),
      Schema.String.check(Schema.isStartingWith('s3:'), Schema.isMinLength(4)),
    ]),
    'RESTIC_REPOSITORY',
  ).pipe(
    Effect.mapError(() => new BackupError({ message: 'RESTIC_REPOSITORY must be an absolute path or s3: repository' })),
  );
  const env = {
    PATH: process.env.PATH,
    RESTIC_REPOSITORY: repository,
    RESTIC_PASSWORD_FILE: yield* Config.NonEmptyString('RESTIC_PASSWORD_FILE').pipe(
      Effect.mapError(() => new BackupError({ message: 'Expected RESTIC_PASSWORD_FILE' })),
    ),
    AWS_SHARED_CREDENTIALS_FILE: repository.startsWith('s3:')
      ? yield* Config.NonEmptyString('AWS_SHARED_CREDENTIALS_FILE').pipe(
          Effect.mapError(() => new BackupError({ message: 'S3 requires AWS_SHARED_CREDENTIALS_FILE' })),
        )
      : undefined,
  };
  return (action: string, ...args: Array<string>) => run('restic', [action, '--no-cache', ...args], env);
});

function run(tool: string, args: Array<string>, env: NodeJS.ProcessEnv = { PATH: process.env.PATH }) {
  const result = spawnSync(tool, args, {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.status !== 0) {
    const operation = tool === 'restic' ? 'restic ' + args[0] : tool;
    const reason = result.signal ?? (result.status === null ? 'could not run' : `exit ${result.status}`);
    throw new BackupError({ message: `${operation} failed (${reason})` });
  }
  return result.stdout;
}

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

const restore = Effect.fn('restore')(function* (db: EffectPgDatabase, socket: string, database: string) {
  const blobs = yield* db.execute('SELECT 1 FROM pg_catalog.pg_largeobject_metadata LIMIT 1', 'objects');
  if (blobs.length) {
    return yield* new BackupError({ message: 'Restore target is not empty' });
  }
  const restic = yield* resticCommand;
  yield* backupStep(() => loadSnapshot(socket, database, restic));
  yield* applyMigrations(db);
  yield* db.select().from(backupRuns).limit(1);
});

const kind = process.argv[2];
await Effect.runPromise(
  Effect.gen(function* () {
    const db = yield* makeWithDefaults();
    const socket = yield* postgresSocket;
    if (kind === 'restore') {
      return yield* restore(db, socket, 'cy');
    }
    if (!Schema.is(BackupKind)(kind)) {
      return yield* new BackupError({ message: 'Expected backup, restore, weekly or monthly' });
    }
    const schemaVersion = yield* checkSchema(db);
    const result = yield* Effect.exit(
      Effect.gen(function* () {
        if (kind === 'backup') {
          const restic = yield* resticCommand;
          // Keep a single restic history when restoring to a machine with a different hostname.
          yield* backupStep(() =>
            restic(
              'backup',
              '--host',
              'cy',
              '--tag',
              'release:' + release,
              '--tag',
              'schema:' + schemaVersion,
              '--stdin-filename',
              'cy.dump',
              '--stdin-from-command',
              '--',
              'pg_dump',
              '-h',
              socket,
              '-Fc',
              '-w',
              'cy',
            ),
          );
        } else if (kind === 'weekly') {
          const restic = yield* resticCommand;
          yield* backupStep(() => restic('check', '--read-data-subset=5%'));
        } else {
          const name = 'cy_check_' + crypto.randomUUID();
          yield* Effect.acquireUseRelease(
            backupStep(() => run('createdb', ['-h', socket, '-w', '-T', 'template0', name])),
            () =>
              makeWithDefaults().pipe(
                Effect.flatMap(target => restore(target, socket, name)),
                Effect.provide(postgres(name)),
              ),
            () => backupStep(() => run('dropdb', ['-h', socket, '-w', name])).pipe(Effect.asVoid),
          );
        }
      }),
    );
    yield* db.insert(backupRuns).values({
      kind,
      release,
      schemaVersion,
      finishedAt: yield* DateTime.nowAsDate,
      succeeded: Exit.isSuccess(result),
    });
    if (Exit.isFailure(result)) {
      return yield* Effect.failCause(result.cause);
    }
  }).pipe(Effect.provide(PostgresLive)),
);
