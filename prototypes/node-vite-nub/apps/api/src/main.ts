import { createServer } from 'node:http';
import { NodeHttpServer, NodeRuntime } from '@effect/platform-node';
import { Effect, Layer } from 'effect';
import { HttpRouter, HttpServer } from 'effect/http';
import { makeApi } from './api.ts';

const ready = Layer.effectDiscard(
  HttpServer.addressFormattedWith(url => Effect.sync(() => console.log(`API_READY ${url}`))),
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
