import { afterAll, beforeAll, expect, it } from 'vite-plus/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// Gate 6: the `crust build` package (.crust/root, from `vp run build`) copied outside the
// repository and every node_modules, run with plain Node. HOME and cwd are scratch
// directories so skill link checks never look at a real agent configuration.
const scratch = mkdtempSync(join(tmpdir(), 'os-probe-artifact-'));
const root = join(scratch, 'stack-probe');
const home = join(scratch, 'home');
const cwd = join(scratch, 'cwd');
const children: ChildProcess[] = [];
let baseUrl = '';

function start(file: string, args: string[], env: NodeJS.ProcessEnv, where = cwd) {
  const child = spawn(process.execPath, [file, ...args], {
    cwd: where,
    env: { PATH: process.env.PATH, HOME: home, ...env },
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
const bin = () => join(root, 'bin/stack-probe.js');

beforeAll(async () => {
  expect(existsSync('.crust/root/bin/stack-probe.js'), 'run `vp run build` first').toBe(true);
  cpSync('.crust/root', root, { recursive: true });
  mkdirSync(home);
  mkdirSync(cwd);
  const api = start('../api/src/main.ts', [], {}, process.cwd());
  baseUrl = (await api.waitFor('stdout', '\n')).match(/^API_READY (\S+)\n/)![1]!;
});
afterAll(() => {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  rmSync(scratch, { recursive: true, force: true });
});

it('the copy is outside the repository and any node_modules, and cannot resolve dependencies', () => {
  for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
    expect(existsSync(join(dir, 'node_modules')), dir).toBe(false);
    expect(existsSync(join(dir, 'pnpm-workspace.yaml')), dir).toBe(false);
  }
  const probe = "import('effect').then(() => console.log('resolved'), () => console.log('unresolved'))";
  expect(execFileSync(process.execPath, ['--input-type=module', '-e', probe], { cwd: root, encoding: 'utf8' })).toBe(
    'unresolved\n',
  );
  expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))).toMatchObject({
    bin: { 'stack-probe': 'bin/stack-probe.js' },
    files: ['bin', 'skills'],
  });
});

it('help is inert and lists the packaged skills where the runtime skill() extension resolves them', async () => {
  const marker = join(scratch, 'help-resources.log');
  const help = await start(bin(), ['--help'], { PROBE_RESOURCE_LOG: marker }).exited;
  expect(help.code, help.stderr).toBe(0);
  expect(help.stderr).toBe('');
  expect(help.stdout).toMatch(/^\s+get$/m);
  expect(help.stdout).toMatch(/^\s+set$/m);
  // Bundled CLI: resolveArtifactDir('skills') is <package root>/skills of the copy itself.
  expect(help.stdout).toContain(`Source: ${join(root, 'skills/stack-probe')}`);
  expect(existsSync(marker), 'help must not acquire resources').toBe(false);
  const manifest = JSON.parse(readFileSync('.crust/manifest.json', 'utf8'));
  const generated = manifest.build['stack-probe'].extensions.find((e: { id: string }) => e.id === 'crust:skills').files;
  expect(globSync('skills/**/*.md', { cwd: root }).sort()).toEqual([...generated].sort());
  expect(readFileSync(join(root, 'skills/stack-probe/SKILL.md'), 'utf8')).toContain('stack-probe');
  // Command metadata reaches the skill: `set` documents its `value` argument.
  expect(readFileSync(join(root, 'skills/stack-probe/commands/set.md'), 'utf8')).toMatch(
    /^\| `value` \| number \| Yes \|/m,
  );
});

it('typed calls against the running API, with resources acquired and released per command', async () => {
  const marker = join(scratch, 'call-resources.log');
  const env = { PROBE_API_URL: baseUrl, PROBE_RESOURCE_LOG: marker };
  for (const [args, value] of [
    [['set', '9'], 9],
    [['get'], 9],
  ] as const) {
    const result = await start(bin(), [...args], env).exited;
    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual({ value, owner: 'anonymous' });
  }
  expect(readFileSync(marker, 'utf8')).toBe('acquired\nreleased\n'.repeat(2));
  const invalid = await start(bin(), ['set', 'nine'], env).exited;
  expect(invalid.code).not.toBe(0);
  expect(invalid.stdout).toBe('');
  expect(readFileSync(marker, 'utf8')).toBe('acquired\nreleased\n'.repeat(2));
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  it(`${signal} interrupts the bundled CLI and releases its resource`, async () => {
    const marker = join(scratch, `${signal}-resources.log`);
    const waiting = start(bin(), ['wait'], { PROBE_API_URL: baseUrl, PROBE_RESOURCE_LOG: marker });
    await waiting.waitFor('stderr', 'READY_FOR_SIGINT');
    waiting.child.kill(signal);
    const result = await waiting.exited;
    expect({ code: result.code, signal: result.signal, resources: readFileSync(marker, 'utf8') }).toEqual({
      code: null,
      signal,
      resources: 'acquired\nreleased\n',
    });
  });
}

it('crust build is inert and reproducible: no API request, no resource, byte-identical .crust', async () => {
  const digest = () =>
    Object.fromEntries(
      globSync('.crust/**/*', { withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name))
        .sort()
        .map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]),
    );
  const before = digest();
  const requests: string[] = [];
  const api = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.writeHead(500).end();
  }).listen(0, '127.0.0.1');
  await once(api, 'listening');
  const marker = join(scratch, 'build-resources.log');
  try {
    // Rebuilds in place with the same inputs (Crust validates by loading the command definitions).
    const build = spawn('node_modules/.bin/crust', ['build'], {
      env: {
        ...process.env,
        PROBE_API_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}`,
        PROBE_RESOURCE_LOG: marker,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    build.stderr!.on('data', chunk => {
      stderr += chunk;
    });
    const [code] = await once(build, 'exit');
    expect(code, stderr).toBe(0);
  } finally {
    api.close();
  }
  expect(requests).toEqual([]);
  expect(existsSync(marker), 'generation must not acquire resources').toBe(false);
  expect(digest()).toEqual(before);
});
