import { createServer } from 'node:http';
import { userInfo } from 'node:os';

import { NodeHttpServer } from '@effect/platform-node';
import { layer as postgresLayer } from '@effect/sql-pg/PgClient';
import { Config, Effect, Layer, Schema } from 'effect';

export { admission } from './admission.ts';

const absolutePath = Schema.String.check(Schema.isStartingWith('/'));
export const stateDirectory = Config.schema(absolutePath, 'CY_STATE_DIR');
export const postgresSocket = Config.schema(absolutePath, 'CY_POSTGRES_SOCKET');
export function postgres(database: string) {
  return Layer.unwrap(
    Effect.map(postgresSocket, host =>
      postgresLayer({ host, username: userInfo().username, database, acquireTimeout: '5 seconds' }),
    ),
  );
}
export const PostgresLive = postgres('cy');

// Port zero asks the OS for an available port in runtime tests; Config.Port starts at one.
const httpPort = Config.schema(Schema.Port, 'PORT');

// The HTTP host: local only, because the reverse proxy is the one way in.
export const HttpLive = Layer.unwrap(
  Effect.map(httpPort, port => NodeHttpServer.layer(createServer, { host: '127.0.0.1', port })),
);
