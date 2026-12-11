import { fileURLToPath } from 'node:url';
import { Effect } from 'effect';
import type { EffectPgDatabase } from 'drizzle-orm/effect-postgres';
import { migrate } from 'drizzle-orm/effect-postgres/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';

export const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url));

// The release includes its own history. Matching just the last name would miss edited or skipped SQL.
export const checkSchema = Effect.fn('checkSchema')(function* (db: EffectPgDatabase) {
  const expected = readMigrationFiles({ migrationsFolder });
  const applied = yield* db.execute('SELECT name, hash FROM drizzle.__drizzle_migrations ORDER BY id', 'objects');
  if (
    !expected.length ||
    expected.length !== applied.length ||
    expected.some(({ name, hash }, i) => name !== applied[i].name || hash !== applied[i].hash)
  ) {
    return yield* Effect.fail(new Error('Schema mismatch: database history does not match this release'));
  }
  return expected.at(-1)!.name;
});

export function applyMigrations(db: EffectPgDatabase) {
  // Include Drizzle's initial journal setup in the same transaction as the pending SQL.
  return db.transaction(() => migrate(db, { migrationsFolder }).pipe(Effect.andThen(checkSchema(db))));
}
