import { createServer } from 'node:http';
import { NodeHttpServer } from '@effect/platform-node';
import { userInfo } from 'node:os';
import * as PgClient from '@effect/sql-pg/PgClient';
import { Config, Effect, Layer, Schema } from 'effect';

const absolutePath = Schema.String.check(Schema.isStartingWith('/'));
export const stateDirectory = Config.schema(absolutePath, 'CY_STATE_DIR');
export const PostgresLive = Layer.unwrap(
  Effect.map(Config.schema(absolutePath, 'CY_POSTGRES_SOCKET'), host =>
    PgClient.layer({ host, username: userInfo().username, database: 'cy', acquireTimeout: '5 seconds' }),
  ),
);

// The HTTP host: local only, because the reverse proxy is the one way in.
export const HttpLive = Layer.unwrap(
  Effect.map(Config.Int('PORT'), port => NodeHttpServer.layer(createServer, { host: '127.0.0.1', port })),
);
