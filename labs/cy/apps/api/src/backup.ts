import { release } from '@cy/core';
import { BackupKind } from '@cy/core/contracts';
import { PostgresLive, postgres, postgresSocket } from '@cy/core/server';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { DateTime, Effect, Exit, Schema } from 'effect';

import { BackupError, backupStep, resticCommand, run } from './backup/restic.ts';
import { restore } from './backup/restore.ts';
import { checkSchema } from './database/migrations.ts';
import { backupRuns } from './database/tables.ts';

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
