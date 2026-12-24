import { Admission, StatusApi } from '@cy/core/http';
import { admission, HttpLive } from '@cy/core/server';
import { NodeRuntime } from '@effect/platform-node';
import { Effect, Layer, Schema } from 'effect';
import { HttpRouter } from 'effect/http';
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from 'effect/http-api';

// Foundation has no production mutation. Count writes to prove that refusals never run a handler.
const probe = HttpApiGroup.make('probe').add(
  HttpApiEndpoint.post('write', '/slow', { payload: Schema.Struct({ value: Schema.Int }), success: Schema.Int }),
);
const api = HttpApi.make('fixture').add(probe).middleware(Admission);
let total = 0;
const handlers = HttpApiBuilder.group(api, 'probe', handlers =>
  handlers.handle('write', ({ payload }) =>
    Effect.gen(function* () {
      total += payload.value;
      yield* Effect.log('SLOW_STARTED');
      yield* Effect.sleep('500 millis');
      return total;
    }),
  ),
);
const routes = HttpApiBuilder.layer(api).pipe(
  Layer.provide(handlers),
  Layer.provide(admission(StatusApi.endpoints.get)),
);
HttpRouter.serve(routes).pipe(Layer.provide(HttpLive), Layer.launch, NodeRuntime.runMain);
