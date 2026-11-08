import { expect, it } from 'vite-plus/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Effect } from 'effect';
import { makeClient } from '@probe/api-client';

it('Node host serves the shared HttpApi to the typed client and shuts down gracefully', async () => {
  const child = spawn(process.execPath, ['src/main.ts'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', chunk => {
    stderr += chunk;
  });
  try {
    for await (const chunk of child.stdout) {
      stdout += chunk;
      if (stdout.includes('\n')) break;
    }
    const baseUrl = stdout.match(/^API_READY (\S+)\n/)?.[1];
    expect(baseUrl, stdout + stderr).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    // Request-specific transport: each caller supplies its own fetch (here, a cookie).
    const as =
      (owner: string): typeof fetch =>
      (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set('cookie', `probe=${owner}`);
        return fetch(input, { ...init, headers });
      };
    const call = <A, E>(
      f: (client: Effect.Success<ReturnType<typeof makeClient>>) => Effect.Effect<A, E>,
      owner = 'a',
    ) => Effect.runPromise(Effect.flatMap(makeClient(baseUrl!, as(owner)), f));
    expect(await call(c => c.counter.set({ payload: { value: 5 } }))).toEqual({ owner: 'a', value: 5 });
    expect(await call(c => c.counter.get(), 'b')).toEqual({ owner: 'b', value: 0 });
    expect(await call(c => c.counter.get())).toEqual({ owner: 'a', value: 5 });

    const rejected = await fetch(`${baseUrl}/value`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"value":"five"}',
    });
    expect(rejected.status).toBe(400);
    expect(await (await fetch(`${baseUrl}/__probe/stats`)).json()).toMatchObject({
      requests: 3,
      reads: { a: 1, b: 1 },
      node: process.version,
    });

    // An idle keep-alive connection from the fetches above must not hold shutdown open.
    const started = performance.now();
    child.kill('SIGTERM');
    const [code] = await once(child, 'exit');
    expect(performance.now() - started).toBeLessThan(3000);
    expect(code, 'Effect runMain reports interruption by signal as 130').toBe(130);
    expect(stderr).toBe('');
    await expect(fetch(`${baseUrl}/value`)).rejects.toThrow();
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});
