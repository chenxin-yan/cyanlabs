import { test } from "bun:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import * as PgClient from "@effect/sql-pg/PgClient";
import { Effect, Exit, Schema } from "effect";
import { eq } from "drizzle-orm";
import * as Drizzle from "drizzle-orm/effect-postgres";
import { createSelectSchema } from "drizzle-orm/effect-schema";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import { database, url } from "../db.ts";
import { records } from "../schema.ts";

test("native SQL codecs, rollback, migration history, cancellation and pool cleanup", async () => {
  const observer = new pg.Client({ connectionString: url, application_name: "os-stack-observer" });
  await observer.connect();
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* PgClient.PgClient;
        const db = yield* Drizzle.makeWithDefaults();
        yield* migrate(db, { migrationsFolder: "migrations" });
        const before = yield* sql`select * from drizzle.__drizzle_migrations`;
        assert.equal(before.length, 1);
        yield* migrate(db, { migrationsFolder: "migrations" });
        assert.deepEqual(yield* sql`select * from drizzle.__drizzle_migrations`, before);
        yield* db.delete(records);
        const row = {
          id: 1,
          title: "quote ' ; drop table probe_records; --",
          optional: null,
          at: new Date("2026-01-02T03:04:05.678Z"),
          data: { nested: ["雪", null] },
          tags: ["one,two", 'a"b', "", "雪"],
        };
        yield* db.insert(records).values(row);
        const selected = yield* db.select().from(records).where(eq(records.title, row.title));
        assert.deepEqual(selected, [row]);
        assert.deepEqual(Schema.decodeUnknownSync(createSelectSchema(records))(selected[0]), row);
        assert.throws(() =>
          Schema.decodeUnknownSync(createSelectSchema(records))({ ...row, id: "wrong" }),
        );
        const rolledBack = yield* Effect.exit(
          db.transaction((tx) =>
            Effect.gen(function* () {
              yield* tx.insert(records).values({ ...row, id: 2 });
              yield* tx.insert(records).values({ ...row, id: 1 });
            }),
          ),
        );
        assert(Exit.isFailure(rolledBack));
        assert.equal((yield* db.select().from(records)).length, 1);

        const started = performance.now();
        const cancelled = yield* Effect.exit(
          sql`select pg_sleep(10)`.pipe(Effect.timeout("150 millis")),
        );
        assert(Exit.isFailure(cancelled));
        const healthy = yield* sql`select 1 as alive`.pipe(Effect.timeout("2 seconds"));
        assert.equal(healthy[0]?.alive, 1);
        assert(
          performance.now() - started < 2500,
          "cancelled query must not monopolize the only connection",
        );
        const active = yield* Effect.promise(() =>
          observer.query(
            "select count(*)::int as n from pg_stat_activity where application_name = 'os-stack-probe' and state = 'active'",
          ),
        );
        assert.equal(active.rows[0].n, 0);
      }).pipe(Effect.provide(database)),
    );

    const remaining = await observer.query(
      "select count(*)::int as n from pg_stat_activity where application_name = 'os-stack-probe'",
    );
    assert.equal(remaining.rows[0].n, 0, "closing the Layer must close all physical connections");

    const dir = mkdtempSync(join(tmpdir(), "os-stack-migration-"));
    try {
      cpSync("migrations", dir, { recursive: true });
      const failing = join(dir, "20990101000000_failure");
      mkdirSync(failing);
      writeFileSync(
        join(failing, "migration.sql"),
        "CREATE TABLE must_rollback(id int);\n--> statement-breakpoint\nSELECT * FROM missing_probe_table;",
      );
      const result = Bun.spawnSync(["bun", "migrate.ts", dir]);
      assert.notEqual(result.exitCode, 0, "failed migration blocks release");
      assert(!result.stdout.toString().includes("MIGRATIONS_OK_RELEASE_MAY_CONTINUE"));
      assert(result.stderr.toString().includes("missing_probe_table"), result.stderr.toString());
      assert.equal(
        (await observer.query("select to_regclass('must_rollback') as name")).rows[0].name,
        null,
      );
      assert.equal(
        (await observer.query("select count(*)::int as n from drizzle.__drizzle_migrations"))
          .rows[0].n,
        1,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    console.log("SQL_CODECS_ROLLBACK_MIGRATIONS_CANCELLATION_CLEANUP_OK");
  } finally {
    await observer.end();
  }
}, 15_000);
