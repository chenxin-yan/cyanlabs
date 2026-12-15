import { BackupKind } from '@cy/core/contracts';
import { inArray } from 'drizzle-orm';
import { boolean, check, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const backupRuns = pgTable(
  'backup_runs',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    kind: text({ enum: BackupKind.literals }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
    succeeded: boolean().notNull(),
    release: text().notNull(),
    schemaVersion: text('schema_version').notNull(),
  },
  table => [check('backup_runs_kind_check', inArray(table.kind, BackupKind.literals))],
);
