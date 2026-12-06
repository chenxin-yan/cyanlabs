import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { Crust } from '@crustjs/core';
import { handler, layer } from '@crustjs/effect';
import { help } from '@crustjs/extensions';
import { skills } from '@crustjs/skills';
import { Context, Effect, Layer } from 'effect';
import { makeClient } from '@probe/api-client';

const mark = (event: string) => {
  if (process.env.PROBE_RESOURCE_LOG) appendFileSync(process.env.PROBE_RESOURCE_LOG, `${event}\n`);
};
class Resource extends Context.Service<Resource, { readonly ready: boolean }>()('ProbeResource') {}
const resource = layer(
  'resource',
  Layer.effect(
    Resource,
    Effect.acquireRelease(
      Effect.sync(() => (mark('acquired'), { ready: true })),
      () => Effect.sync(() => mark('released')),
    ),
  ),
);
const client = Effect.suspend(() => {
  const baseUrl = process.env.PROBE_API_URL;
  assert(baseUrl && new URL(baseUrl).hostname === '127.0.0.1', 'use the local probe API only');
  return makeClient(baseUrl);
});

export const app = new Crust('stack-probe', { description: 'Disposable stack check', version: '0.0.0' })
  .extend(help())
  .extend(skills({}))
  .provide(resource())
  .command('get', c =>
    c.use(resource).action(
      handler(({ stdout }) =>
        Effect.gen(function* () {
          yield* Resource;
          const api = yield* client;
          stdout(JSON.stringify(yield* api.counter.get()));
        }),
      ),
    ),
  )
  .command('set', c =>
    c
      .use(resource)
      .args({ name: 'value', type: 'number', required: true })
      .action(
        handler(({ args, stdout }) =>
          Effect.gen(function* () {
            yield* Resource;
            const api = yield* client;
            stdout(JSON.stringify(yield* api.counter.set({ payload: { value: args.value } })));
          }),
        ),
      ),
  )
  .command('wait', c =>
    c.use(resource).action(
      handler(({ stderr }) =>
        Effect.gen(function* () {
          yield* Resource;
          stderr('READY_FOR_SIGINT');
          // A real timer: Effect.never holds no Node handle, so the process would exit 13.
          yield* Effect.sleep('1 hour');
        }),
      ),
    ),
  );

// Crust sets the exit code and handles SIGINT and SIGTERM: finalizers run, then the process dies by
// that signal.
if (import.meta.main) await app.execute();
