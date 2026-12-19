import { DateTime, Option, Schema } from 'effect';

// Round-trip the API's toISOString() format so impossible dates cannot silently roll forward.
const FinishedAt = Schema.String.check(
  Schema.makeFilter(value => Option.exists(DateTime.make(value), date => DateTime.formatIso(date) === value), {
    expected: 'a UTC ISO timestamp with milliseconds',
  }),
);

export const Release = Schema.String.check(Schema.isNonEmpty({ expected: 'a non-empty CY_RELEASE' }));
export const releaseMismatchStatus = 409;
export class ReleaseMismatch extends Schema.TaggedError<ReleaseMismatch>()(
  'ReleaseMismatch',
  { release: Release, clientRelease: Release },
  { httpApiStatus: releaseMismatchStatus },
) {}
export const diskLimitPercent = 85;
export const BackupKind = Schema.Literals(['backup', 'weekly', 'monthly']);
export const Status = Schema.Struct({
  release: Release,
  clientRelease: Schema.NullOr(Release),
  database: Schema.Struct({ available: Schema.Boolean, schemaVersion: Schema.NonEmptyString }),
  disk: Schema.Struct({
    usedPercent: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
    limitPercent: Schema.Literal(diskLimitPercent),
  }),
  backup: Schema.Struct({
    latestRun: Schema.NullOr(Schema.Struct({ kind: BackupKind, finishedAt: FinishedAt, succeeded: Schema.Boolean })),
    lastSuccess: Schema.NullOr(
      Schema.Struct({ finishedAt: FinishedAt, ageSeconds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
    ),
  }),
});
