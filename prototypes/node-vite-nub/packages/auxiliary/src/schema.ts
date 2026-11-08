import { integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const labels = pgTable('collection_probe_labels', {
  id: integer().primaryKey(),
  title: text().notNull(),
});

// Codec fixture for the runtime SQL checks (null, timestamptz, jsonb, text[]).
export const records = pgTable('probe_records', {
  id: integer().primaryKey(),
  title: text().notNull(),
  optional: text(),
  at: timestamp({ withTimezone: true, mode: 'date' }).notNull(),
  data: jsonb().$type<{ nested: (string | null)[] }>().notNull(),
  tags: text().array().notNull(),
});
