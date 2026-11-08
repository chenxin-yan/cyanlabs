import { expect, it } from '@effect/vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as PgClient from '@effect/sql-pg/PgClient';
import { Effect, Exit, Redacted, Schema } from 'effect';
import { eq } from 'drizzle-orm';
import * as Drizzle from 'drizzle-orm/effect-postgres';
import { migrate } from 'drizzle-orm/effect-postgres/migrator';
import { createSelectSchema } from 'drizzle-orm/effect-schema';
import { records } from '@probe/auxiliary/schema';
import { database, migrationsFolder, url } from '../../src/db.ts';

// it.live: real clock for timeouts (it.effect's TestClock never fires them).
// Out-of-band connection with its own application_name, so counts exclude it.
const observer = PgClient.layer({ url: Redacted.make(url), applicationName: 'os-stack-observer' });
const historyLength = readdirSync(migrationsFolder, { withFileTypes: true }).filter(e => e.isDirectory()).length;

it.live('native SQL codecs, parameters, rollback, migration history, interruption and pool cleanup', () =>
  Effect.gen(function* () {
    const observe = yield* PgClient.PgClient;
    yield* Effect.gen(function* () {
      const sql = yield* PgClient.PgClient;
      const db = yield* Drizzle.makeWithDefaults();
      yield* migrate(db, { migrationsFolder });
      const before = yield* sql`select * from drizzle.__drizzle_migrations order by id`;
      expect(before).toHaveLength(historyLength);
      yield* migrate(db, { migrationsFolder });
      expect(yield* sql`select * from drizzle.__drizzle_migrations order by id`).toEqual(before);

      yield* db.delete(records);
      const row = {
        id: 1,
        title: "quote ' ; drop table probe_records; --",
        optional: null,
        at: new Date('2026-01-02T03:04:05.678Z'),
        data: { nested: ['雪', null] },
        tags: ['one,two', 'a"b', '', '雪'],
      };
      yield* db.insert(records).values(row);
      const selected = yield* db.select().from(records).where(eq(records.title, row.title));
      expect(selected).toEqual([row]);
      expect(Schema.decodeUnknownSync(createSelectSchema(records))(selected[0])).toEqual(row);
      expect(() => Schema.decodeUnknownSync(createSelectSchema(records))({ ...row, id: 'wrong' })).toThrow();
      // The same hostile text through Effect SQL's tagged template stays a bound parameter.
      expect(yield* sql`select ${row.title}::text as title`).toEqual([{ title: row.title }]);

      const rolledBack = yield* Effect.exit(
        db.transaction(tx =>
          Effect.gen(function* () {
            yield* tx.insert(records).values({ ...row, id: 2 });
            yield* tx.insert(records).values({ ...row, id: 1 });
          }),
        ),
      );
      expect(Exit.isFailure(rolledBack)).toBe(true);
      expect(yield* db.select().from(records)).toHaveLength(1);

      const started = performance.now();
      const interrupted = yield* Effect.exit(sql`select pg_sleep(10)`.pipe(Effect.timeout('150 millis')));
      expect(Exit.isFailure(interrupted)).toBe(true);
      const healthy = yield* sql`select 1 as alive`.pipe(Effect.timeout('2 seconds'));
      expect(healthy[0]?.alive).toBe(1);
      expect(performance.now() - started, 'interrupted query must not hold the only connection').toBeLessThan(2500);
      const active = yield* observe`select count(*)::int as n from pg_stat_activity
        where application_name = 'os-stack-probe' and state = 'active' and pid <> pg_backend_pid()`;
      expect(active[0]?.n).toBe(0);
      expect(
        (yield* observe`select count(*)::int as n from pg_stat_activity
        where query like '%pg_sleep(10)%' and pid <> pg_backend_pid()`)[0]?.n,
      ).toBe(0);
    }).pipe(Effect.provide(database));

    const remaining =
      yield* observe`select count(*)::int as n from pg_stat_activity where application_name = 'os-stack-probe'`;
    expect(remaining[0]?.n, 'closing the Layer must close all physical connections').toBe(0);
  }).pipe(Effect.provide(observer)),
);

it.live('failed migration exits non-zero and applies nothing', () =>
  Effect.gen(function* () {
    const observe = yield* PgClient.PgClient;
    const dir = mkdtempSync(join(tmpdir(), 'os-stack-migration-'));
    yield* Effect.addFinalizer(() => Effect.sync(() => rmSync(dir, { recursive: true, force: true })));
    cpSync(migrationsFolder, dir, { recursive: true });
    const failing = join(dir, '20990101000000_failure');
    mkdirSync(failing);
    writeFileSync(
      join(failing, 'migration.sql'),
      'CREATE TABLE must_rollback(id int);\n--> statement-breakpoint\nSELECT * FROM missing_probe_table;',
    );
    const result = spawnSync(process.execPath, ['src/migrate.ts', dir], { encoding: 'utf8' });
    expect(result.status, result.stderr).not.toBe(0);
    expect(result.stdout).not.toContain('MIGRATIONS_OK_RELEASE_MAY_CONTINUE');
    expect(result.stderr).toContain('missing_probe_table');
    expect((yield* observe`select to_regclass('must_rollback')::text as name`)[0]?.name).toBe(null);
    expect((yield* observe`select count(*)::int as n from drizzle.__drizzle_migrations`)[0]?.n).toBe(historyLength);
  }).pipe(Effect.provide(observer)),
);
