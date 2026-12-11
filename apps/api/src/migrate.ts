import { Effect } from 'effect';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { migrate } from 'drizzle-orm/effect-postgres/migrator';
import { PostgresLive } from '@cyanlabs/core/server';
import { checkSchema, migrationsFolder } from './database.ts';

await Effect.runPromise(
  Effect.gen(function* () {
    const db = yield* makeWithDefaults();
    // Include Drizzle's initial journal setup in the same transaction as the pending SQL.
    yield* db.transaction(() => migrate(db, { migrationsFolder }).pipe(Effect.andThen(checkSchema(db))));
  }).pipe(Effect.provide(PostgresLive)),
);
