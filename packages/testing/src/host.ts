import { spawn } from 'node:child_process';
import { once } from 'node:events';

// Return before the server listens so callers can register teardown even if startup fails.
export function startHost(file: string, env: Record<string, string> = {}, nodeArgs: Array<string> = []) {
  const child = spawn(process.execPath, [...nodeArgs, file], {
    env: { PATH: process.env.PATH, PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => (output += chunk));
  }
  const exited = once(child, 'exit').then(() => ({ code: child.exitCode, signal: child.signalCode, output }));
  async function logged(pattern: RegExp) {
    for (;;) {
      const match = output.match(pattern);
      if (match) {
        return match;
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`exited before ${pattern}: ${output}`);
      }
      await Promise.race([once(child.stdout, 'data'), exited]);
    }
  }
  const url = logged(/(?<=Listening on )http:\/\/[\w.:]+/).then(match => match[0]);
  async function stop() {
    child.kill('SIGKILL');
    await exited;
  }
  return { url, child, exited, logged, stop };
}
