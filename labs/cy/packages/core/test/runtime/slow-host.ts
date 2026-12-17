import { HttpLive } from '@cyanlabs/cy-core/server';
// Fixture: Core's HTTP host with one slow route, launched the way an application entry does.
import { NodeRuntime } from '@effect/platform-node';
import { Effect, Layer } from 'effect';
import { HttpRouter, HttpServerResponse } from 'effect/http';

const slow = Effect.log('SLOW_STARTED').pipe(
  Effect.andThen(Effect.sleep('500 millis')),
  Effect.as(HttpServerResponse.text('finished')),
);
HttpRouter.serve(HttpRouter.add('GET', '/slow', slow)).pipe(Layer.provide(HttpLive), Layer.launch, NodeRuntime.runMain);
