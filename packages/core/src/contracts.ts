import { Schema } from 'effect';

export const diskLimitPercent = 85;
export const BackupKind = Schema.Literals(['backup', 'weekly', 'monthly']);
export const Status = Schema.Struct({
  release: Schema.String,
  databaseUp: Schema.Boolean,
  latestRun: Schema.NullOr(
    Schema.Struct({
      kind: BackupKind,
      finishedAt: Schema.String,
      succeeded: Schema.Boolean,
    }),
  ),
  lastGoodBackup: Schema.NullOr(
    Schema.Struct({ finishedAt: Schema.String, ageSeconds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  ),
  schemaVersion: Schema.NonEmptyString,
  diskUsedPercent: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  diskLimitPercent: Schema.Literal(diskLimitPercent),
});
