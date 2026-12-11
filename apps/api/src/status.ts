import { statfs } from 'node:fs/promises';
import type { EffectPgDatabase } from 'drizzle-orm/effect-postgres';
import { Effect } from 'effect';
import { HttpApiBuilder } from 'effect/http-api';
import { Api } from '@cyanlabs/api-client/contract';
import { release } from '@cyanlabs/core';
import { diskLimitPercent } from '@cyanlabs/core/contracts';

export function statusLive(db: EffectPgDatabase, schemaVersion: string, stateDir: string) {
  const health = Effect.all({
    databaseUp: db.execute('SELECT 1').pipe(Effect.timeout('5 seconds'), Effect.isSuccess),
    diskUsedPercent: Effect.tryPromise(async () => {
      const { blocks, bfree, bavail } = await statfs(stateDir);
      // Like df, exclude reserved blocks from the capacity available to the service.
      const used = blocks - bfree;
      return used + bavail > 0 ? Math.ceil((100 * used) / (used + bavail)) : null;
    }).pipe(Effect.orElseSucceed(() => null)),
  });
  return HttpApiBuilder.group(Api, 'status', handlers =>
    handlers.handle('get', () =>
      Effect.map(health, result => ({ release, schemaVersion, diskLimitPercent, ...result })),
    ),
  );
}
