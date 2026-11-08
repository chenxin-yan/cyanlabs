import { defineConfig } from 'drizzle-kit';

// Deliberately root-relative: the package scripts change to the probe root first.
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./packages/counter/src/schema.ts', './packages/auxiliary/src/schema.ts'],
  out: './packages/db/migrations',
});
