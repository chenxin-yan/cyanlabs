import { statfs } from 'node:fs/promises';

import { Api } from '@cy/api-client/contract';
import { release } from '@cy/core';
import { diskLimitPercent } from '@cy/core/contracts';
import { releaseHeader } from '@cy/core/http';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { EffectPgDatabase } from 'drizzle-orm/effect-postgres';
import { Clock, Effect } from 'effect';
import { HttpApiBuilder } from 'effect/http-api';

import { backupRuns } from './database/tables.ts';

const backupHistory = Effect.fnUntraced(function* (db: EffectPgDatabase) {
  const { kind, finishedAt, succeeded, id } = backupRuns;
  // A backup can finish during the request. Read both facts from the same Postgres snapshot.
  const success = db
    .select({ finishedAt })
    .from(backupRuns)
    .where(and(eq(kind, 'backup'), eq(succeeded, true)))
    .orderBy(desc(finishedAt))
    .limit(1)
    .as('last_success');
  const [latest] = yield* db
    .select({ kind, finishedAt, succeeded, lastSuccess: success.finishedAt })
    .from(backupRuns)
    .leftJoin(success, sql`true`)
    .orderBy(desc(finishedAt), desc(id))
    .limit(1);
  const now = yield* Clock.currentTimeMillis;
  return {
    latestRun: latest
      ? { kind: latest.kind, succeeded: latest.succeeded, finishedAt: latest.finishedAt.toISOString() }
      : null,
    lastSuccess: latest?.lastSuccess
      ? {
          finishedAt: latest.lastSuccess.toISOString(),
          ageSeconds: Math.max(0, Math.ceil((now - latest.lastSuccess.getTime()) / 1000)),
        }
      : null,
  };
});

function live(db: EffectPgDatabase, schemaVersion: string, stateDir: string) {
  const health = Effect.all({
    history: backupHistory(db).pipe(
      // Leave time to report database unavailability inside the CLI's five-second deadline.
      Effect.timeout('3 seconds'),
      Effect.orElseSucceed(() => null),
    ),
    diskUsedPercent: Effect.tryPromise(async () => {
      const { blocks, bfree, bavail } = await statfs(stateDir);
      // Like df, exclude reserved blocks from the capacity available to the service.
      const used = blocks - bfree;
      return used + bavail > 0 ? Math.ceil((100 * used) / (used + bavail)) : null;
    }).pipe(Effect.orElseSucceed(() => null)),
  });
  return HttpApiBuilder.group(Api, 'status', handlers =>
    handlers.handle('get', ({ request }) =>
      Effect.map(health, ({ history, diskUsedPercent }) => ({
        release,
        clientRelease: request.headers[releaseHeader] ?? null,
        database: { available: history !== null, schemaVersion },
        disk: { usedPercent: diskUsedPercent, limitPercent: diskLimitPercent },
        backup: history ?? { latestRun: null, lastSuccess: null },
      })),
    ),
  );
}

export const Status = { live };
