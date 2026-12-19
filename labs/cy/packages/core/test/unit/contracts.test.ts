import { Status } from '@cy/core/contracts';
import { Schema } from 'effect';
import { expect, it } from 'vite-plus/test';

const decode = Schema.decodeUnknownSync(Status);
const finishedAt = '2024-02-29T12:34:56.789Z';
const status = {
  release: 'dev',
  clientRelease: null,
  database: { available: true, schemaVersion: 'example' },
  disk: { usedPercent: 86, limitPercent: 85 },
  backup: {
    latestRun: { kind: 'backup', finishedAt, succeeded: true },
    lastSuccess: { finishedAt, ageSeconds: 0 },
  },
};

it('preserves timestamp strings even when the reported system is unhealthy', () => {
  expect(decode(status)).toEqual(status);
});

it('rejects an empty release', () => {
  expect(() => decode({ ...status, release: '' })).toThrow(/release/);
});

it.each([
  ['latestRun', '2025-02-29T12:34:56.789Z'],
  ['lastSuccess', 'not-a-date'],
  ['lastSuccess', '2024-02-29'],
] as const)('rejects %s.finishedAt = %s', (field, invalid) => {
  const run = { ...status.backup[field], finishedAt: invalid };
  expect(() => decode({ ...status, backup: { ...status.backup, [field]: run } })).toThrow(/finishedAt/);
});
