import { expect, it } from 'vite-plus/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const children: ChildProcess[] = [];
function start(file: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  const child = spawn(process.execPath, [file, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => {
    stdout += chunk;
  });
  child.stderr.on('data', chunk => {
    stderr += chunk;
  });
  const exited = once(child, 'exit').then(([code, signal]) => ({
    code: code as number | null,
    signal,
    stdout,
    stderr,
  }));
  const waitFor = async (stream: 'stdout' | 'stderr', text: string) => {
    while (!(stream === 'stdout' ? stdout : stderr).includes(text)) {
      if (child.exitCode !== null) throw new Error(`exited before ${text}: ${stdout}${stderr}`);
      await once(child[stream], 'data');
    }
    return stream === 'stdout' ? stdout : stderr;
  };
  return { child, exited, waitFor };
}

it('typed CLI over the shared HttpApi: invalid input, inert help, streams and SIGINT finalizers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'os-stack-cli-'));
  try {
    const api = start('../api/src/main.ts', []);
    const baseUrl = (await api.waitFor('stdout', '\n')).match(/^API_READY (\S+)\n/)![1]!;
    const requests = async () => (await (await fetch(`${baseUrl}/__probe/stats`)).json()).requests;
    const marker = join(dir, 'resources.log');
    const env = { ...process.env, PROBE_API_URL: baseUrl, PROBE_RESOURCE_LOG: marker };
    const cli = (...args: string[]) => start('src/cli.ts', args, env).exited;

    const help = await cli('--help');
    expect(help.code, help.stderr).toBe(0);
    expect(help.stdout).toContain('get');
    expect(help.stdout).toContain('set');
    expect(help.stderr).toBe('');
    expect(existsSync(marker), 'help must not acquire resources').toBe(false);

    const invalid = await cli('set', 'not-a-number');
    expect(invalid.code).not.toBe(0);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr.length).toBeGreaterThan(0);
    expect(existsSync(marker), 'invalid input must not acquire resources').toBe(false);
    expect(await requests()).toBe(0);

    for (const [args, value] of [
      [['get'], 0],
      [['set', '42'], 42],
      [['get'], 42],
    ] as const) {
      const result = await cli(...args);
      expect(result.code, result.stderr).toBe(0);
      expect(result.stderr).toBe('');
      expect(JSON.parse(result.stdout)).toEqual({ value, owner: 'anonymous' });
    }
    expect(await requests()).toBe(3);
    expect(readFileSync(marker, 'utf8')).toBe('acquired\nreleased\n'.repeat(3));

    const waiting = start('src/cli.ts', ['wait'], env);
    await waiting.waitFor('stderr', 'READY_FOR_SIGINT');
    waiting.child.kill('SIGINT');
    const interrupted = await waiting.exited;
    expect({ code: interrupted.code, signal: interrupted.signal }).toEqual({ code: null, signal: 'SIGINT' });
    expect(interrupted.stdout).toBe('');
    expect(readFileSync(marker, 'utf8')).toBe('acquired\nreleased\n'.repeat(4));
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
});
