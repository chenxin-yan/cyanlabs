import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { Crust, defineCommand } from '@crustjs/core';
import { handler, layer } from '@crustjs/effect';
import { help } from '@crustjs/extensions';
import { skill } from '@crustjs/skills';
import { Context, Effect, Layer } from 'effect';
import { makeClient } from '@probe/api-client';
import { runSync, SYNC_REFUSAL_EXIT, SyncError, syncService, syncStatus } from './sync.ts';

// One OS release identity for the CLI, its skills and the API it may synchronize with.
const release = '0.0.0';
const config = { name: 'config', type: 'path', required: true, description: 'Generated Sync settings file' } as const;
// Crust exits 1 for every failure; a `sync run` refusal gets its own status so supervisors do not restart it.
let refused = false;
// Set by `sync run`, which exits as soon as its shutdown is done (main guard below).
let syncRun = false;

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

const sync = defineCommand('sync', c =>
  c
    .command('run', c =>
      c.flags(config).action(({ flags, signal, stderr }) => {
        syncRun = true;
        return runSync(flags.config, release, signal, stderr).catch(error => {
          refused = error instanceof SyncError;
          throw error;
        });
      }),
    )
    .command('status', c =>
      c
        .flags(config)
        .action(async ({ flags, stdout }) => stdout(JSON.stringify(await syncStatus(flags.config, release), null, 2))),
    )
    .command('up', c =>
      c.flags(config).action(async ({ flags, stdout }) => stdout(await syncService(flags.config, 'up'))),
    )
    .command('down', c =>
      c.flags(config).action(async ({ flags, stdout }) => stdout(await syncService(flags.config, 'down'))),
    ),
);

export const app = new Crust('stack-probe', { description: 'Disposable stack check', version: release })
  .extend(help())
  .extend(skill({}))
  .provide(resource())
  .command('get', c =>
    c.action(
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
    c.args({ name: 'value', type: 'number', required: true }).action(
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
    c.action(
      handler(({ stderr }) =>
        Effect.gen(function* () {
          yield* Resource;
          stderr('READY_FOR_SIGINT');
          // A real timer: Effect.never holds no Node handle, so the process would exit 13.
          yield* Effect.sleep('1 hour');
        }),
      ),
    ),
  )
  .add(sync);

if (import.meta.main) {
  // Crust 0.5.6 handles only SIGINT; a supervisor's SIGTERM must cancel through the caller signal.
  const stop = new AbortController();
  process.once('SIGTERM', () => stop.abort());
  const code = await app.execute({ signal: stop.signal });
  process.exitCode = code === 1 && refused ? SYNC_REFUSAL_EXIT : code;
  // Owner decision Q49: an aborted fetch connect keeps the event loop alive until undici's 10 s connect
  // timeout (nodejs/undici#4405). runSync has written its last status and closed its locks by now (its
  // writes are synchronous), so `sync run` exits once stderr has flushed instead of waiting for the loop.
  if (syncRun) process.stderr.write('', () => process.exit());
}
