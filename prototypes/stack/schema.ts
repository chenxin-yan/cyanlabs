import { integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const records = pgTable("probe_records", {
  id: integer().primaryKey(),
  title: text().notNull(),
  optional: text(),
  at: timestamp({ withTimezone: true, mode: "date" }).notNull(),
  data: jsonb().$type<{ nested: (string | null)[] }>().notNull(),
  tags: text().array().notNull(),
});
