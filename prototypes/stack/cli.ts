import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { Crust } from "@crustjs/core";
import { handler, layer } from "@crustjs/effect";
import { help } from "@crustjs/extensions";
import { Context, Effect, Layer } from "effect";
import { makeClient } from "@os/api-client";

class Resource extends Context.Service<Resource, { readonly ready: boolean }>()("ProbeResource") {}
const resource = layer(
  "resource",
  Layer.effect(
    Resource,
    Effect.acquireRelease(
      Effect.sync(() => {
        if (process.env.PROBE_RESOURCE_LOG)
          appendFileSync(process.env.PROBE_RESOURCE_LOG, "acquired\n");
        return { ready: true };
      }),
      () =>
        Effect.sync(() => {
          if (process.env.PROBE_RESOURCE_LOG)
            appendFileSync(process.env.PROBE_RESOURCE_LOG, "released\n");
        }),
    ),
  ),
);
const client = Effect.suspend(() => {
  const baseUrl = process.env.PROBE_API_URL;
  assert(baseUrl && new URL(baseUrl).hostname === "127.0.0.1", "use the local probe API only");
  return makeClient(baseUrl);
});

export const app = new Crust("stack-probe", {
  description: "Disposable stack check",
  version: "0.0.0",
})
  .extend(help())
  .provide(resource())
  .command("get", (c) =>
    c.action(
      handler(({ stdout }) =>
        Effect.gen(function* () {
          const apiClient = yield* client;
          stdout(JSON.stringify(yield* apiClient.counter.get()) + "\n");
        }),
      ),
    ),
  )
  .command("set", (c) =>
    c.args({ name: "value", type: "number", required: true }).action(
      handler(({ args, stdout }) =>
        Effect.gen(function* () {
          const apiClient = yield* client;
          stdout(
            JSON.stringify(yield* apiClient.counter.set({ payload: { value: args.value } })) + "\n",
          );
        }),
      ),
    ),
  )
  .command("wait", (c) =>
    c.action(
      handler(({ stderr }) =>
        Effect.gen(function* () {
          stderr("READY_FOR_SIGINT\n");
          yield* Effect.never;
        }),
      ),
    ),
  );

if (import.meta.main) await app.execute();
