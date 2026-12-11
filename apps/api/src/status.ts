import { Effect } from 'effect';
import { HttpApiBuilder } from 'effect/http-api';
import { Api } from '@cyanlabs/api-client/contract';
import { release } from '@cyanlabs/core';

export const StatusLive = HttpApiBuilder.group(Api, 'status', handlers =>
  handlers.handle('get', () => Effect.succeed({ release })),
);
