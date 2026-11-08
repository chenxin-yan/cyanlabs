import { Effect } from 'effect';
import * as Drizzle from 'drizzle-orm/effect-postgres';
import { migrate } from 'drizzle-orm/effect-postgres/migrator';
import { database, migrationsFolder } from './db.ts';

// Release step: applies pending history in one transaction; any failure exits non-zero.
await Effect.runPromise(
  Effect.gen(function* () {
    const db = yield* Drizzle.makeWithDefaults();
    yield* migrate(db, { migrationsFolder: process.argv[2] ?? migrationsFolder });
  }).pipe(Effect.provide(database)),
);
console.log('MIGRATIONS_OK_RELEASE_MAY_CONTINUE');
