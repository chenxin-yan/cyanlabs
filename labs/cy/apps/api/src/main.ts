import { Api } from '@cyanlabs/cy-api-client/contract';
import { HttpLive, PostgresLive, stateDirectory } from '@cyanlabs/cy-core/server';
import { NodeRuntime } from '@effect/platform-node';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { Effect, Layer } from 'effect';
import { HttpRouter } from 'effect/http';
import { HttpApiBuilder } from 'effect/http-api';

import { checkSchema } from './database.ts';
import { statusLive } from './status.ts';

// runMain turns SIGTERM into an interrupt: the server drains, then the process exits 130.
Effect.gen(function* () {
  const db = yield* makeWithDefaults();
  const schemaVersion = yield* checkSchema(db);
  const status = statusLive(db, schemaVersion, yield* stateDirectory);
  const routes = HttpApiBuilder.layer(Api).pipe(Layer.provide(status));
  return yield* HttpRouter.serve(routes).pipe(Layer.provide(HttpLive), Layer.launch);
}).pipe(Effect.provide(PostgresLive), NodeRuntime.runMain);
