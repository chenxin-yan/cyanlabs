import { NodeRuntime } from '@effect/platform-node';
import { Layer } from 'effect';
import { HttpRouter } from 'effect/http';
import { HttpApiBuilder } from 'effect/http-api';
import { Api } from '@cyanlabs/api-client/contract';
import { HttpLive } from '@cyanlabs/core/server';
import { StatusLive } from './status.ts';

// runMain turns SIGTERM into an interrupt: the server drains, then the process exits 130.
HttpRouter.serve(HttpApiBuilder.layer(Api).pipe(Layer.provide(StatusLive))).pipe(
  Layer.provide(HttpLive),
  Layer.launch,
  NodeRuntime.runMain,
);
