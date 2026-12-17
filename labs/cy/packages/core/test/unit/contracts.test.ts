import { Status } from '@cyanlabs/cy-core/contracts';
import { Schema } from 'effect';
import { expect, it } from 'vite-plus/test';

const decode = Schema.decodeUnknownSync(Status);
const finishedAt = '2024-02-29T12:34:56.789Z';
const status = {
  release: 'dev',
  schemaVersion: 'example',
  databaseUp: true,
  diskUsedPercent: 86,
  diskLimitPercent: 85,
  latestRun: { kind: 'backup', finishedAt, succeeded: true },
  lastGoodBackup: { finishedAt, ageSeconds: 0 },
};

it('preserves timestamp strings even when the reported system is unhealthy', () => {
  expect(decode(status)).toEqual(status);
});

it('rejects an empty release', () => {
  expect(() => decode({ ...status, release: '' })).toThrow(/release/);
});

it.each([
  ['latestRun', '2025-02-29T12:34:56.789Z'],
  ['lastGoodBackup', 'not-a-date'],
  ['lastGoodBackup', '2024-02-29'],
] as const)('rejects %s.finishedAt = %s', (field, invalid) => {
  const run = { ...status[field], finishedAt: invalid };
  expect(() => decode({ ...status, [field]: run })).toThrow(/finishedAt/);
});
