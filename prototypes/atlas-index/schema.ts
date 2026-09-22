import { boolean, index, integer, pgSchema, text } from "drizzle-orm/pg-core";

export const scratch = pgSchema("atlas_index_prototype");

export const notes = scratch.table("notes", {
  path: text().primaryKey(),
  revision: integer().notNull(),
  noteId: text(),
  filename: text().notNull(),
  role: text(),
  status: text(),
  draft: boolean().notNull(),
  malformed: boolean().notNull(),
}, (t) => [index().on(t.role, t.status), index().on(t.noteId), index().on(t.filename)]);

export const links = scratch.table("links", {
  source: text().notNull(),
  target: text().notNull(),
  resolvedPath: text(),
  resolution: text().notNull(),
}, (t) => [index().on(t.resolvedPath), index().on(t.target)]);
