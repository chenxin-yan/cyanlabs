import { integer, pgTable } from "drizzle-orm/pg-core";

export const counters = pgTable("collection_probe_counters", {
  id: integer().primaryKey(),
  value: integer().notNull(),
});
