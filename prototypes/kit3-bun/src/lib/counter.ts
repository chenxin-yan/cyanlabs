import { makeClient } from "@os/api-client";
import { queryOptions } from "@tanstack/svelte-query";
import { Effect } from "effect";

export function counterOptions(baseUrl: string, fetcher = globalThis.fetch) {
  return queryOptions({
    queryKey: ["counter"],
    staleTime: 30_000,
    retry: false,
    queryFn: ({ signal }) =>
      Effect.runPromise(
        Effect.flatMap(makeClient(baseUrl, fetcher), (client) => client.counter.get()),
        { signal },
      ),
  });
}

export function setCounter(baseUrl: string, value: number) {
  return Effect.runPromise(
    Effect.flatMap(makeClient(baseUrl), (client) => client.counter.set({ payload: { value } })),
  );
}
