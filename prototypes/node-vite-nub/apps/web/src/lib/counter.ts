import { makeClient } from '@probe/api-client';
import { queryOptions } from '@tanstack/svelte-query';
import { Effect, Schedule } from 'effect';
import { HttpClientError } from 'effect/http';

// ADR-0014 read retry: network failures and 502/503/504 only, never validation or cancellation.
const transient = (error: unknown) =>
  HttpClientError.isHttpClientError(error) &&
  (error.reason._tag === 'TransportError' || [502, 503, 504].includes(error.response?.status ?? 0));

// ADR-0014 query policy. Query's own retry is off: the one retry (250 ms, browser only) lives in
// the read so that both attempts share the 5 s OS-local deadline. SSR passes `ssr: true`.
export function counterOptions(baseUrl: string, fetcher = globalThis.fetch, ssr = false) {
  return queryOptions({
    queryKey: ['counter'],
    // Counted from dataUpdatedAt, which hydration carries over from the server fetch.
    staleTime: 5_000,
    // Query pauses the poll on hidden pages (refetchIntervalInBackground: false) and offline.
    refetchInterval: 5_000,
    retry: false,
    // Reading `signal` lets Query abort the request when the last observer goes away.
    queryFn: ({ signal }) => {
      const read = Effect.flatMap(makeClient(baseUrl, fetcher), client => client.counter.get());
      const attempts = ssr ? read : Effect.retry(read, { times: 1, schedule: Schedule.spaced(250), while: transient });
      return Effect.runPromise(Effect.timeout(attempts, 5_000), { signal });
    },
  });
}

export function setCounter(baseUrl: string, value: number) {
  return Effect.runPromise(Effect.flatMap(makeClient(baseUrl), client => client.counter.set({ payload: { value } })));
}
