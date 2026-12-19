import { Admission, releaseHeader, requestHeader } from '@cy/core/http';
import { Effect } from 'effect';
import { HttpClientRequest } from 'effect/http';
import { HttpApiClient, HttpApiMiddleware } from 'effect/http-api';

import { Api } from './contract.ts';

function make(baseUrl: string, release: string) {
  const admission = HttpApiMiddleware.layerClient(Admission, ({ request, next }) =>
    next(HttpClientRequest.setHeaders(request, { [requestHeader]: '1', [releaseHeader]: release })),
  );
  return HttpApiClient.make(Api, { baseUrl }).pipe(Effect.provide(admission));
}

export const ApiClient = { make };
