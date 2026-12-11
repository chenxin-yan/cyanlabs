import { boolean, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { BackupKind } from '@cyanlabs/core/contracts';

export const backupRuns = pgTable('backup_runs', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  kind: text({ enum: BackupKind.literals }).notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
  succeeded: boolean().notNull(),
  release: text().notNull(),
  schemaVersion: text('schema_version').notNull(),
});
