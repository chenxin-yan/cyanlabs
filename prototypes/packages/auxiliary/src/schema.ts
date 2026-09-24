import { integer, pgTable, text } from "drizzle-orm/pg-core";

export const labels = pgTable("collection_probe_labels", {
  id: integer().primaryKey(),
  title: text().notNull(),
});
