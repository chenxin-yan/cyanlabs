import { Effect } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { HttpApiClient } from 'effect/http-api';

import { Api } from './contract.ts';

export const makeClient = (baseUrl: string) =>
  HttpApiClient.make(Api, { baseUrl }).pipe(Effect.provide(FetchHttpClient.layer));
