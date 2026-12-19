import { resolve } from 'node:path';

import type { EffectPgDatabase } from 'drizzle-orm/effect-postgres';
import { migrate } from 'drizzle-orm/effect-postgres/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { Effect, Schema } from 'effect';

class SchemaMismatch extends Schema.TaggedError<SchemaMismatch, { readonly brand: unique symbol }>()('SchemaMismatch', {
  message: Schema.String,
}) {}

// vpx runs the sources in place. A built release must only use the history shipped beside it.
export const migrationsFolder = resolve(
  import.meta.dirname,
  import.meta.filename.endsWith('.ts') ? '../../../../packages/db/migrations' : 'migrations',
);

// The release includes its own history. Matching just the last name would miss edited or skipped SQL.
export const checkSchema = Effect.fn('checkSchema')(function* (db: EffectPgDatabase) {
  const expected = readMigrationFiles({ migrationsFolder });
  const applied = yield* db.execute('SELECT name, hash FROM drizzle.__drizzle_migrations ORDER BY id', 'objects');
  const latest = expected.at(-1);
  if (
    !latest ||
    expected.length !== applied.length ||
    expected.some(({ name, hash }, i) => name !== applied[i]?.name || hash !== applied[i]?.hash)
  ) {
    return yield* new SchemaMismatch({ message: 'Schema mismatch: database history does not match this release' });
  }
  return latest.name;
});

export function applyMigrations(db: EffectPgDatabase) {
  // Include Drizzle's initial journal setup in the same transaction as the pending SQL.
  return db.transaction(() => migrate(db, { migrationsFolder }).pipe(Effect.andThen(checkSchema(db))));
}
