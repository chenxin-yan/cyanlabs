import { Effect } from 'effect';
import { HttpApiBuilder } from 'effect/http-api';
import { Api } from '@cy/api-client/contract';
import { release } from '@cy/core';

export const StatusLive = HttpApiBuilder.group(Api, 'status', handlers =>
  handlers.handle('get', () => Effect.succeed({ release })),
);
