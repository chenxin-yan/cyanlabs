import { NodeRuntime } from '@effect/platform-node';
import { Effect, Layer } from 'effect';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { HttpRouter } from 'effect/http';
import { HttpApiBuilder } from 'effect/http-api';
import { Api } from '@cyanlabs/api-client/contract';
import { HttpLive, PostgresLive, stateDirectory } from '@cyanlabs/core/server';
import { checkSchema } from './database.ts';
import { statusLive } from './status.ts';

// runMain turns SIGTERM into an interrupt: the server drains, then the process exits 130.
Effect.gen(function* () {
  const db = yield* makeWithDefaults();
  const schemaVersion = yield* checkSchema(db);
  const status = statusLive(db, schemaVersion, yield* stateDirectory);
  const routes = HttpApiBuilder.layer(Api).pipe(Layer.provide(status));
  yield* HttpRouter.serve(routes).pipe(Layer.provide(HttpLive), Layer.launch);
}).pipe(Effect.provide(PostgresLive), NodeRuntime.runMain);
