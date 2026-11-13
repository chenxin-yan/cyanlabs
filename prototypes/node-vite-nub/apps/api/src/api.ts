import { Effect, Layer } from 'effect';
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http';
import { HttpApiBuilder } from 'effect/http-api';
import { api } from '@probe/api-client/contract';

// Synthetic per-cookie state makes accidental SSR cache sharing observable.
export function makeApi() {
  const values = new Map<string, number>();
  const reads = new Map<string, number>();
  let requests = 0;
  const owner = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    return request.cookies.probe ?? 'anonymous';
  });
  const handlers = HttpApiBuilder.group(api, 'counter', h =>
    h
      .handle('get', () =>
        Effect.map(owner, owner => {
          requests++;
          reads.set(owner, (reads.get(owner) ?? 0) + 1);
          return { owner, value: values.get(owner) ?? 0 };
        }),
      )
      .handle('set', ({ payload }) =>
        Effect.map(owner, owner => {
          requests++;
          values.set(owner, payload.value);
          return { owner, value: payload.value };
        }),
      ),
  );
  // Diagnostic route outside the shared contract, for request-count assertions.
  const stats = HttpRouter.add(
    'GET',
    '/__probe/stats',
    Effect.sync(() =>
      HttpServerResponse.jsonUnsafe({ requests, reads: Object.fromEntries(reads), node: process.version }),
    ),
  );
  // Diagnostic slow response for the shutdown drain check; announces itself once in flight.
  const slow = HttpRouter.add(
    'GET',
    '/__probe/slow',
    Effect.sync(() => console.log('SLOW_STARTED')).pipe(
      Effect.andThen(Effect.sleep('500 millis')),
      Effect.as(HttpServerResponse.text('finished')),
    ),
  );
  // Diagnostic release identity for the #35 Sync stand-in hub; PROBE_RELEASE is set by the test.
  const release = HttpRouter.add(
    'GET',
    '/__probe/release',
    Effect.sync(() => HttpServerResponse.jsonUnsafe({ release: process.env.PROBE_RELEASE ?? null })),
  );
  return Layer.mergeAll(HttpApiBuilder.layer(api).pipe(Layer.provide(handlers)), stats, slow, release);
}
