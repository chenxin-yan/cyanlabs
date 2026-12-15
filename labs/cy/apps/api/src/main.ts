import { Api } from '@cy/api-client/contract';
import { admission, HttpLive, PostgresLive, stateDirectory } from '@cy/core/server';
import { NodeRuntime } from '@effect/platform-node';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { Effect, Layer } from 'effect';
import { FindMyWay, HttpRouter } from 'effect/http';
import { HttpApiBuilder } from 'effect/http-api';

import { checkSchema } from './database/migrations.ts';
import { Status } from './status.ts';

// runMain turns SIGTERM into an interrupt: the server drains, then the process exits 130.
Effect.gen(function* () {
  const db = yield* makeWithDefaults();
  const schemaVersion = yield* checkSchema(db);
  const status = Status.live(db, schemaVersion, yield* stateDirectory);
  const routes = HttpApiBuilder.layer(Api).pipe(
    Layer.provide(status),
    Layer.provide(admission(Api.groups.status.endpoints.get)),
  );
  // Route exactly the same path that admission exempts from release matching.
  return yield* HttpRouter.serve(routes, { routerConfig: FindMyWay.strictConfig }).pipe(
    Layer.provide(HttpLive),
    Layer.launch,
  );
}).pipe(Effect.provide(PostgresLive), NodeRuntime.runMain);
