import { DateTime, Option, Schema } from 'effect';

// Round-trip the API's toISOString() format so impossible dates cannot silently roll forward.
const FinishedAt = Schema.String.check(
  Schema.makeFilter(value => Option.exists(DateTime.make(value), date => DateTime.formatIso(date) === value), {
    expected: 'a UTC ISO timestamp with milliseconds',
  }),
);

export const Release = Schema.String.check(Schema.isNonEmpty({ expected: 'a non-empty CY_RELEASE' }));
export const diskLimitPercent = 85;
export const BackupKind = Schema.Literals(['backup', 'weekly', 'monthly']);
export const Status = Schema.Struct({
  release: Release,
  databaseUp: Schema.Boolean,
  latestRun: Schema.NullOr(
    Schema.Struct({
      kind: BackupKind,
      finishedAt: FinishedAt,
      succeeded: Schema.Boolean,
    }),
  ),
  lastGoodBackup: Schema.NullOr(
    Schema.Struct({ finishedAt: FinishedAt, ageSeconds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  ),
  schemaVersion: Schema.NonEmptyString,
  diskUsedPercent: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  diskLimitPercent: Schema.Literal(diskLimitPercent),
});
