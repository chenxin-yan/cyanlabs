import { afterEach, expect, it } from 'vite-plus/test';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Effect } from 'effect';
import { makeClient } from '@probe/api-client';

// Gate 2: the `dev` script and Vite+'s bundled vpx (node_modules/.bin, no global CLI).
const vpx = 'node_modules/.bin/vpx';
const hook = resolve('../../tooling/record-loaded.mjs');
const devArgs = () => {
  const script: string | undefined = JSON.parse(readFileSync('package.json', 'utf8')).scripts.dev;
  expect(script, 'apps/api has a dev script').toMatch(/^vpx /);
  return script!.split(' ').slice(1);
};

const children: ChildProcess[] = [];
const scratch: string[] = [];
afterEach(() => {
  for (const child of children.splice(0))
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// Every process started for one run carries this marker in its arguments.
function start(command: string, args: string[], marker = `--probe-run=${process.pid}-${Math.random()}`) {
  const loaded = join(mkdtempSync(join(tmpdir(), 'os-probe-runner-')), 'loaded.jsonl');
  scratch.push(resolve(loaded, '..'));
  const child = spawn(command, [...args, marker], {
    env: { ...process.env, PROBE_LOADED_LOG: loaded },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let stdout = '';
  let stderr = '';
  child.stdout!.on('data', chunk => {
    stdout += chunk;
  });
  child.stderr!.on('data', chunk => {
    stderr += chunk;
  });
  const exited = once(child, 'exit').then(([code, signal]) => ({ code, signal }));
  const count = (text: string) => stdout.split(text).length - 1;
  const waitFor = async (text: string, times = 1) => {
    const deadline = Date.now() + 15_000;
    while (count(text) < times) {
      if (child.exitCode !== null || Date.now() > deadline) throw new Error(`no ${text} x${times}: ${stdout}${stderr}`);
      await new Promise(r => setTimeout(r, 50));
    }
    return [...stdout.matchAll(/API_READY (\S+)/g)].at(-1)![1]!;
  };
  const loadedRecords = () =>
    readFileSync(loaded, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
  const survivors = () => {
    try {
      return execFileSync('pgrep', ['-f', '--', marker], { encoding: 'utf8' }).trim();
    } catch {
      return ''; // pgrep exits 1 when nothing matches
    }
  };
  return { child, exited, waitFor, count, loadedRecords, survivors, output: () => stdout + stderr };
}

const get = (baseUrl: string) => Effect.runPromise(Effect.flatMap(makeClient(baseUrl), c => c.counter.get()));

const loaders = {
  vpx: [vpx, ['--import', hook, 'src/main.ts']],
  'node --import vite-plus/register': [
    process.execPath,
    ['--import', 'vite-plus/register', '--import', hook, 'src/main.ts'],
  ],
} as const;
for (const [name, [command, args]] of Object.entries(loaders))
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    it(`${name} runs the API from TS source over workspace exports, one Effect copy; ${signal} runs finalizers`, async () => {
      const run = start(command, [...args]);
      const baseUrl = await run.waitFor('API_READY');
      expect(await get(baseUrl)).toEqual({ owner: 'anonymous', value: 0 });
      run.child.kill(signal);
      expect(await run.exited, run.output()).toEqual({ code: 130, signal: null });
      expect(run.count('API_STOPPED'), run.output()).toBe(1);
      await expect(fetch(`${baseUrl}/value`)).rejects.toThrow();
      expect(run.survivors()).toBe('');
      const [record] = run.loadedRecords();
      expect(record.execArgv.join(' ')).toMatch(/vite-plus\/(register|dist\/script-register\.js)/);
      expect(record.effect).toHaveLength(1);
      // Source exports resolve through the pnpm symlinks to the real workspace files.
      for (const file of ['packages/api-client/src/contract.ts', 'packages/counter/src/http.ts'])
        expect(record.workspace).toContain(`file://${resolve('../..', file)}`);
    });
  }

it('stack traces point at the true .ts line through the loader source map', () => {
  const source = readFileSync('test/runner/stack.ts', 'utf8').split('\n');
  const line = source.findIndex(text => text.includes('throw new Error')) + 1;
  const trace = (command: string, args: string[], env: NodeJS.ProcessEnv = {}) => {
    try {
      execFileSync(command, [...args, 'test/runner/stack.ts'], { env: { ...process.env, ...env }, stdio: 'pipe' });
    } catch (error) {
      return String((error as { stderr: Buffer }).stderr).match(/at fail \(.*stack\.ts:(\d+):\d+\)/)![1];
    }
    throw new Error('stack.ts did not throw');
  };
  expect(trace(vpx, [])).toBe(String(line));
  expect(trace(process.execPath, ['--import', 'vite-plus/register'])).toBe(String(line));
  // Without the map, the same loader reports the line in its emitted JavaScript.
  expect(trace(vpx, [], { PROBE_DISABLE_SOURCE_MAPS: '1' })).not.toBe(String(line));
});

it('loader propagation is bounded: spawned `node child.js` has no loader, fork() inherits it', () => {
  const report = JSON.parse(execFileSync(vpx, ['test/runner/spawn.ts'], { encoding: 'utf8' }));
  expect(report.parent.join(' ')).toContain('vite-plus/dist/script-register.js');
  expect(report.spawned).toEqual({ execArgv: [], nodeOptions: null });
  expect(report.forked).toEqual({ execArgv: report.parent, nodeOptions: null });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  it(`dev script restarts on edits to packages/counter and the entry; ${signal} stops watcher and app`, async () => {
    const edited = ['../../packages/counter/src/http.ts', 'src/main.ts'];
    const originals = edited.map(file => readFileSync(file, 'utf8'));
    try {
      const args = devArgs();
      const entry = args.pop()!;
      const run = start(vpx, [...args, '--import', hook, entry]);
      await run.waitFor('API_READY');
      let runs = 1;
      for (const [index, file] of edited.entries()) {
        for (const content of [`${originals[index]}// probe edit\n`, originals[index]!]) {
          writeFileSync(file, content);
          const baseUrl = await run.waitFor('API_READY', ++runs);
          expect(run.count('API_STOPPED'), 'the previous app ran its finalizers').toBe(runs - 1);
          expect(await get(baseUrl)).toEqual({ owner: 'anonymous', value: 0 });
        }
      }
      run.child.kill(signal);
      expect(await run.exited, 'the watcher reports the app exit status').toEqual({ code: 130, signal: null });
      expect(run.count('API_STOPPED'), run.output()).toBe(runs);
      expect(run.survivors()).toBe('');
      const records = run.loadedRecords();
      expect(records).toHaveLength(runs);
      expect(new Set(records.flatMap(record => record.effect)).size).toBe(1);
    } finally {
      edited.forEach((file, index) => writeFileSync(file, originals[index]!));
    }
  });
}

it('plain Node runs the API source without the loader (source form; the release form is dist, test/artifact)', async () => {
  const run = start(process.execPath, ['--import', hook, 'src/main.ts']);
  const baseUrl = await run.waitFor('API_READY');
  expect(await get(baseUrl)).toEqual({ owner: 'anonymous', value: 0 });
  run.child.kill('SIGTERM');
  expect(await run.exited).toEqual({ code: 130, signal: null });
  const [record] = run.loadedRecords();
  expect(record.execArgv).toEqual(['--import', hook]);
  expect(record.effect).toHaveLength(1);
});

it('vpx resolves tsconfig paths, .js specifiers of .ts files and extensionless imports', () => {
  const fixture = 'test/runner/resolve/main.ts';
  expect(execFileSync(vpx, [fixture], { encoding: 'utf8' })).toBe('["paths","js-ext","bare"]\n');
  // Control: Node type stripping alone resolves none of them.
  const plain = spawnSync(process.execPath, [fixture], { encoding: 'utf8' });
  expect(plain.status).not.toBe(0);
  expect(plain.stderr).toMatch(/ERR_MODULE_NOT_FOUND/);
});
