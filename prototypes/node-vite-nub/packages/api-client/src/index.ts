import { Effect } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { HttpApiClient } from 'effect/http-api';
import { api } from './contract.ts';

export function makeClient(baseUrl: string, fetcher = globalThis.fetch) {
  return HttpApiClient.make(api, { baseUrl }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, fetcher),
  );
}
