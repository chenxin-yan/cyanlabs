import { createServer } from 'node:http';
import { NodeHttpServer, NodeRuntime } from '@effect/platform-node';
import { Effect, Layer } from 'effect';
import { HttpRouter, HttpServer } from 'effect/http';
import { makeApi } from './api.ts';

// API_STOPPED comes from a finalizer, so it shows that shutdown released the host's layers.
const ready = Layer.effectDiscard(
  Effect.acquireRelease(
    HttpServer.addressFormattedWith(url => Effect.sync(() => console.log(`API_READY ${url}`))),
    () => Effect.sync(() => console.log('API_STOPPED')),
  ),
);

HttpRouter.serve(makeApi(), { disableLogger: true, disableListenLog: true }).pipe(
  Layer.merge(ready),
  Layer.provide(
    NodeHttpServer.layer(createServer, {
      host: '127.0.0.1',
      port: Number(process.env.PORT ?? 0),
      gracefulShutdownTimeout: '5 seconds',
    }),
  ),
  Layer.launch,
  NodeRuntime.runMain,
);
