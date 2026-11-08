import { afterAll, beforeAll, expect, it } from 'vite-plus/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Gate 2: the CLI `dev` script (Vite+'s bundled vpx) and plain Node, against a plain-Node API host.
const hook = resolve('../../tooling/record-loaded.mjs');
const dir = mkdtempSync(join(tmpdir(), 'os-probe-cli-runner-'));
const children: ChildProcess[] = [];
let baseUrl = '';

function start(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let stdout = '';
  let stderr = '';
  child.stdout!.on('data', chunk => {
    stdout += chunk;
  });
  child.stderr!.on('data', chunk => {
    stderr += chunk;
  });
  const exited = once(child, 'exit').then(([code, signal]) => ({ code, signal, stdout, stderr }));
  const waitFor = async (stream: 'stdout' | 'stderr', text: string) => {
    while (!(stream === 'stdout' ? stdout : stderr).includes(text)) {
      if (child.exitCode !== null) throw new Error(`exited before ${text}: ${stdout}${stderr}`);
      await once(child[stream]!, 'data');
    }
    return stream === 'stdout' ? stdout : stderr;
  };
  return { child, exited, waitFor };
}

const dev = () => {
  const script: string | undefined = JSON.parse(readFileSync('package.json', 'utf8')).scripts.dev;
  expect(script, 'apps/cli has a dev script').toMatch(/^vpx /);
  const [, ...args] = script!.split(' ');
  return { command: 'node_modules/.bin/vpx', args };
};
const plain = { command: process.execPath, args: ['src/cli.ts'] };

beforeAll(async () => {
  const api = start(process.execPath, ['../api/src/main.ts'], {});
  baseUrl = (await api.waitFor('stdout', '\n')).match(/^API_READY (\S+)\n/)![1]!;
});
afterAll(() => {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
});

it('dev script runs the CLI from TS source: inert help, typed calls, one Effect copy', async () => {
  const { command, args } = dev();
  const marker = join(dir, 'dev-resources.log');
  const loaded = join(dir, 'dev-loaded.jsonl');
  const env = { PROBE_API_URL: baseUrl, PROBE_RESOURCE_LOG: marker, PROBE_LOADED_LOG: loaded };
  const cli = (...rest: string[]) => {
    const entry = args.at(-1)!;
    return start(command, [...args.slice(0, -1), '--import', hook, entry, ...rest], env).exited;
  };

  const help = await cli('--help');
  expect(help.code, help.stderr).toBe(0);
  expect(help.stdout).toContain('get');
  expect(help.stdout).toContain('set');
  expect(help.stderr).toBe('');
  expect(existsSync(marker), 'help must not acquire resources').toBe(false);

  for (const [rest, value] of [
    [['set', '7'], 7],
    [['get'], 7],
  ] as const) {
    const result = await cli(...rest);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual({ value, owner: 'anonymous' });
  }
  expect(readFileSync(marker, 'utf8')).toBe('acquired\nreleased\n'.repeat(2));
  const records = readFileSync(loaded, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  expect(records).toHaveLength(3);
  for (const record of records) {
    expect(record.execArgv.join(' ')).toContain('vite-plus/dist/script-register.js');
    expect(record.effect).toHaveLength(1);
  }
  expect(new Set(records.flatMap(record => record.effect)).size).toBe(1);
  expect(records.at(-1).workspace).toContain(`file://${resolve('../../packages/api-client/src/index.ts')}`);
});

it('node --import vite-plus/register runs the CLI source with one Effect copy', async () => {
  const loaded = join(dir, 'register-loaded.jsonl');
  const env = { PROBE_API_URL: baseUrl, PROBE_LOADED_LOG: loaded };
  const args = ['--import', 'vite-plus/register', '--import', hook, 'src/cli.ts', 'get'];
  const result = await start(process.execPath, args, env).exited;
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ value: 7, owner: 'anonymous' });
  const record = JSON.parse(readFileSync(loaded, 'utf8'));
  expect(record.execArgv.join(' ')).toContain('vite-plus/register');
  expect(record.effect).toHaveLength(1);
});

for (const [name, runner] of [
  ['dev script (vpx)', 'dev'],
  ['plain node', 'plain'],
] as const) {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    it(`${name}: ${signal} interrupts a running command and releases its resource`, async () => {
      const { command, args } = runner === 'dev' ? dev() : plain;
      const marker = join(dir, `${runner}-${signal}.log`);
      const waiting = start(command, [...args, 'wait'], { PROBE_API_URL: baseUrl, PROBE_RESOURCE_LOG: marker });
      await waiting.waitFor('stderr', 'READY_FOR_SIGINT');
      waiting.child.kill(signal);
      const result = await waiting.exited;
      const resources = readFileSync(marker, 'utf8');
      expect({ code: result.code, signal: result.signal, resources }, result.stderr).toEqual({
        code: 130,
        signal: null,
        resources: 'acquired\nreleased\n',
      });
      expect(result.stdout).toBe('');
      expect(() => execFileSync('ps', ['-p', String(waiting.child.pid)])).toThrow(); // gone, no orphan under that PID
    });
  }
}
