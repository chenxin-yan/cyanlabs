import { createServer } from 'node:http';
import { NodeHttpServer } from '@effect/platform-node';
import { Config, Effect, Layer } from 'effect';

// The HTTP host: local only, because the reverse proxy is the one way in.
export const HttpLive = Layer.unwrap(
  Effect.map(Config.Int('PORT'), port => NodeHttpServer.layer(createServer, { host: '127.0.0.1', port })),
);
