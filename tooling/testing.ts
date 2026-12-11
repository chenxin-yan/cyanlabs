import { spawn } from 'node:child_process';
import { once } from 'node:events';

// Starts a server entry as a real process on plain Node (no loader, no inherited NODE_OPTIONS)
// on a free local port. It returns at once, so the caller can register `stop` before waiting for
// `url`, which resolves when the process logs its address.
export function startHost(file: string, env: Record<string, string> = {}, nodeArgs: string[] = []) {
  const child = spawn(process.execPath, [...nodeArgs, file], {
    env: { PATH: process.env.PATH, PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => (output += chunk));
  const exited = once(child, 'exit').then(([code, signal]) => ({ code, signal, output }));
  async function logged(pattern: RegExp) {
    for (;;) {
      const match = output.match(pattern);
      if (match) return match;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`exited before ${pattern}: ${output}`);
      await Promise.race([once(child.stdout, 'data'), exited]);
    }
  }
  const url = logged(/Listening on (http:\/\/[\w.:]+)/).then(match => match[1]!);
  return { url, child, exited, logged, stop: () => child.kill('SIGKILL') };
}
