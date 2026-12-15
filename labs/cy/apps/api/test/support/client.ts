import { ApiClient } from '@cy/api-client';
import { release } from '@cy/core';
import { NodeHttpClient } from '@effect/platform-node';
import { Effect } from 'effect';

export function readStatus(url: string, clientRelease = release) {
  return Effect.runPromise(
    ApiClient.make(url, clientRelease).pipe(
      Effect.flatMap(client => client.status.get()),
      Effect.provide(NodeHttpClient.layerNodeHttp),
    ),
  );
}
