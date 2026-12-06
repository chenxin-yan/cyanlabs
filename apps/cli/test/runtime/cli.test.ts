import { afterAll, beforeAll, expect, it } from 'vite-plus/test';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { startHost } from '../../../../tooling/testing.ts';

// The packaged `cy` (`.crust/root` from `vp run build`), copied outside the repository and run as
// a real program on plain Node against the built API. HOME and the configuration directory are
// scratch, so no real configuration or agent setup is read.
const scratch = mkdtempSync(join(tmpdir(), 'cy-cli-'));
const release = process.env.PUBLIC_CY_RELEASE ?? 'dev';
let api: Awaited<ReturnType<typeof startHost>>;

function cy(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [join(scratch, 'cy/bin/cy.js'), ...args], {
    cwd: scratch,
    env: { PATH: process.env.PATH, HOME: join(scratch, 'home'), XDG_CONFIG_HOME: join(scratch, 'config'), ...env },
    encoding: 'utf8',
    timeout: 10_000,
  });
}

beforeAll(async () => {
  cpSync('.crust/root', join(scratch, 'cy'), { recursive: true });
  api = await startHost('../api/dist/main.mjs');
});
afterAll(() => {
  api?.child.kill('SIGKILL');
  rmSync(scratch, { recursive: true, force: true });
});

it('status --json prints the answer as JSON on standard output and nothing else', () => {
  const result = cy(['status', '--json'], { CY_SERVER: api.url });
  expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
  expect(JSON.parse(result.stdout)).toEqual({ release });
});

it('status prints the running release for a person', () => {
  const result = cy(['status'], { CY_SERVER: api.url });
  expect(result).toMatchObject({ status: 0, stdout: `release  ${release}\n`, stderr: '' });
});

it('an unreachable server fails with a typed error and no result', () => {
  // Nothing listens on port 1.
  const env = { CY_SERVER: 'http://127.0.0.1:1' };
  const machine = cy(['status', '--json'], env);
  expect({ status: machine.status, stdout: machine.stdout }).toEqual({ status: 1, stdout: '' });
  expect(JSON.parse(machine.stderr)).toEqual({
    code: 'UNREACHABLE',
    message: 'Cannot reach the Cy server at http://127.0.0.1:1.',
  });
  const person = cy(['status'], env);
  expect(person).toMatchObject({
    status: 1,
    stdout: '',
    stderr: 'Error: Cannot reach the Cy server at http://127.0.0.1:1.\n',
  });
});

it('the server address comes from the configuration file, and CY_SERVER overrides it', () => {
  mkdirSync(join(scratch, 'config/cy'), { recursive: true });
  writeFileSync(join(scratch, 'config/cy/config.json'), JSON.stringify({ server: api.url }));
  try {
    expect(cy(['status'])).toMatchObject({ status: 0, stdout: `release  ${release}\n` });
    expect(cy(['status'], { CY_SERVER: 'http://127.0.0.1:1' }).stderr).toContain('http://127.0.0.1:1');
  } finally {
    rmSync(join(scratch, 'config'), { recursive: true });
  }
});

it('with no server configured it fails at once instead of asking, even with standard input held open', async () => {
  const child = spawn(process.execPath, [join(scratch, 'cy/bin/cy.js'), 'status', '--json'], {
    cwd: scratch,
    env: { PATH: process.env.PATH, HOME: join(scratch, 'home'), XDG_CONFIG_HOME: join(scratch, 'config') },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', chunk => (stderr += chunk));
  // The test's own timeout is the failure signal for a command that waits.
  const [status] = await once(child, 'exit');
  child.stdin.end();
  expect(status).toBe(2);
  expect(JSON.parse(stderr)).toMatchObject({ code: 'VALIDATION', message: expect.stringContaining('--server') });
});

it('the package runs outside any dependency tree and carries the skills generated for its release', () => {
  for (let dir = scratch; dir !== dirname(dir); dir = dirname(dir)) {
    expect(existsSync(join(dir, 'node_modules')), dir).toBe(false);
  }
  expect(cy(['--version']).stdout).toBe(`cy v${release}\n`);
  const skill = (file: string) => readFileSync(join(scratch, 'cy/skills/cy', file), 'utf8');
  expect(skill('SKILL.md')).toContain(`version: "${release}"`);
  expect(skill('SKILL.md')).toContain('| `cy status` | runnable |');
  // The skill documents the result an agent gets from --json.
  expect(skill('commands/status.md')).toContain('"required":["release"]');
});
