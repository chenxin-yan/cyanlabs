import { PostgresLive } from '@cy/core/server';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { Effect } from 'effect';

import { applyMigrations, checkSchema } from './database/migrations.ts';

const mode = process.argv[2];
if (process.argv.length > 3 || (mode !== undefined && mode !== '--check')) {
  throw new Error('Usage: migrate.mjs [--check]');
}
const operation = mode === '--check' ? checkSchema : applyMigrations;
await Effect.runPromise(makeWithDefaults().pipe(Effect.flatMap(operation), Effect.provide(PostgresLive)));
