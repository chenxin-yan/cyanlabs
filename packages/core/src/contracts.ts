import { Schema } from 'effect';

export const diskLimitPercent = 85;
export const Status = Schema.Struct({
  release: Schema.String,
  databaseUp: Schema.Boolean,
  schemaVersion: Schema.NonEmptyString,
  diskUsedPercent: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  diskLimitPercent: Schema.Literal(diskLimitPercent),
});
