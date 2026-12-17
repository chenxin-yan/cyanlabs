import { PostgresLive } from '@cyanlabs/cy-core/server';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { Effect } from 'effect';

import { applyMigrations } from './database.ts';

await Effect.runPromise(makeWithDefaults().pipe(Effect.flatMap(applyMigrations), Effect.provide(PostgresLive)));
