import { Config, Effect, Layer, Schema } from 'effect';
import { HttpEffect, HttpMethod, HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from 'effect/http';
import type { HttpApiEndpoint } from 'effect/http-api';

import { Release, ReleaseMismatch, releaseMismatchStatus } from './contracts.ts';
import { Admission, releaseHeader, requestHeader } from './http.ts';
import { release } from './index.ts';

const publicOrigin = Config.schema(
  Schema.String.check(
    Schema.makeFilter(
      value => {
        const url = URL.parse(value);
        return (
          url?.origin === value &&
          (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))
        );
      },
      { expected: 'an exact HTTPS origin or local loopback origin' },
    ),
  ),
  'CY_ORIGIN',
);
const allowedOrigin = HttpServer.addressFormattedWith(local => publicOrigin.pipe(Config.withDefault(local)));

function admitted({ headers, method }: HttpServerRequest.HttpServerRequest, origin: string) {
  if (headers[requestHeader] !== '1') {
    return false;
  }
  if (!Object.keys(headers).some(name => name.startsWith('sec-fetch-'))) {
    return headers.origin === undefined;
  }
  // Same-origin browser GETs can omit Origin. Writes must still supply it.
  return (
    (headers.origin === origin || (method === 'GET' && headers.origin === undefined)) &&
    headers['sec-fetch-site'] === 'same-origin' &&
    (headers['sec-fetch-mode'] === 'cors' || headers['sec-fetch-mode'] === 'same-origin') &&
    headers['sec-fetch-dest'] === 'empty'
  );
}

type StatusRoute = Pick<HttpApiEndpoint.Top, 'method' | 'path'>;

// Check before routing: a client from another release may call a path that no longer exists.
function refusal(request: HttpServerRequest.HttpServerRequest, origin: string, status: StatusRoute) {
  const { headers, method, url } = request;
  if (method === 'OPTIONS' || !admitted(request, origin)) {
    return HttpServerResponse.empty({ status: 403 });
  }
  const clientRelease = headers[releaseHeader];
  if (clientRelease !== undefined && !Schema.is(Release)(clientRelease)) {
    return HttpServerResponse.empty({ status: 400 });
  }
  if (
    clientRelease !== undefined &&
    clientRelease !== release &&
    (method !== status.method || url.split('?')[0] !== status.path)
  ) {
    return HttpServerResponse.jsonUnsafe(new ReleaseMismatch({ release, clientRelease }), {
      status: releaseMismatchStatus,
    });
  }
}

// The router falls back from HEAD to GET, and HttpApi ignores bodies on payload-free endpoints.
const endpointChecks = Layer.succeed(Admission, (next, { endpoint }) =>
  Effect.gen(function* () {
    const { method, headers } = yield* HttpServerRequest.HttpServerRequest;
    const query = yield* HttpServerRequest.ParsedSearchParams;
    if (
      headers['x-http-method-override'] !== undefined ||
      headers['x-method-override'] !== undefined ||
      headers['x-http-method'] !== undefined ||
      query._method !== undefined
    ) {
      return HttpServerResponse.empty({ status: 400 });
    }
    if (method !== endpoint.method) {
      return HttpServerResponse.empty({ status: 405 });
    }
    const type = headers['content-type'];
    if (!HttpMethod.hasBody(method) || endpoint.payload.size === 0) {
      if (type !== undefined || headers['transfer-encoding'] !== undefined || Number(headers['content-length']) > 0) {
        return HttpServerResponse.empty({ status: 415 });
      }
    } else {
      const mediaType = type?.split(';')[0]?.trim().toLowerCase();
      if (!mediaType || !endpoint.payload.has(mediaType)) {
        return HttpServerResponse.empty({ status: 415 });
      }
    }
    return yield* next;
  }),
);

export function admission(status: StatusRoute) {
  const beforeRouting = HttpRouter.middleware(
    Effect.map(
      allowedOrigin,
      origin => next =>
        Effect.gen(function* () {
          yield* HttpEffect.appendPreResponseHandler((_, response) =>
            Effect.succeed(HttpServerResponse.setHeader(response, 'cache-control', 'no-store')),
          );
          const denied = refusal(yield* HttpServerRequest.HttpServerRequest, origin, status);
          return denied ?? (yield* next);
        }),
    ),
    { global: true },
  );
  return Layer.merge(beforeRouting, endpointChecks);
}
