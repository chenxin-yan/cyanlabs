import { PostgresLive } from '@cy/core/server';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { Effect } from 'effect';

import { applyMigrations } from './database/migrations.ts';

await Effect.runPromise(makeWithDefaults().pipe(Effect.flatMap(applyMigrations), Effect.provide(PostgresLive)));
