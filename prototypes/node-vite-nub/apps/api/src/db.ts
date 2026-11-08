import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import * as PgClient from '@effect/sql-pg/PgClient';
import { Redacted } from 'effect';

const target = process.env.PROBE_DATABASE_URL;
assert(target, 'PROBE_DATABASE_URL must point to the disposable probe cluster (with-postgres.sh)');
const parsed = new URL(target);
assert(
  parsed.hostname === '127.0.0.1' && parsed.pathname === '/os_stack_probe',
  'Only the local disposable os_stack_probe database is allowed',
);
export const url: string = target;
export const migrationsFolder = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));
export const database = PgClient.layer({
  url: Redacted.make(url),
  applicationName: 'os-stack-probe',
  maxConnections: 1,
});
