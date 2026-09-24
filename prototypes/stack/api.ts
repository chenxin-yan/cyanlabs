import { BunHttpServer } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerRequest } from "effect/unstable/http";
import { HttpApiBuilder } from "effect/unstable/httpapi";
import { api } from "@os/api-client/contract";

export function makeApi() {
  // Synthetic per-cookie state makes accidental SSR cache sharing observable.
  const values = new Map<string, number>();
  const reads = new Map<string, number>();
  let requests = 0;
  const handlers = HttpApiBuilder.group(api, "counter", (h) =>
    h
      .handle("get", () =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const owner = request.cookies.probe ?? "anonymous";
          requests++;
          reads.set(owner, (reads.get(owner) ?? 0) + 1);
          return { owner, value: values.get(owner) ?? 0 };
        }),
      )
      .handle("set", ({ payload }) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const owner = request.cookies.probe ?? "anonymous";
          requests++;
          values.set(owner, payload.value);
          return { owner, value: payload.value };
        }),
      ),
  );
  const web = HttpRouter.toWebHandler(
    HttpApiBuilder.layer(api).pipe(
      Layer.provide(handlers),
      Layer.provide(BunHttpServer.layerHttpServices),
    ),
    { disableLogger: true },
  );
  return { ...web, requests: () => requests, reads: () => Object.fromEntries(reads) };
}
