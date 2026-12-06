import { spawn } from 'node:child_process';
import { once } from 'node:events';

// Starts a server entry as a real process on plain Node (no loader, no inherited NODE_OPTIONS)
// on a free local port, and resolves once it logs its address. The process never outlives the test
// worker, whatever the test does.
export async function startHost(file: string, env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [file], {
    env: { PATH: process.env.PATH, PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  process.once('exit', () => child.kill('SIGKILL'));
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
  const url = (await logged(/Listening on (http:\/\/[\w.:]+)/))[1]!;
  return { url, child, exited, logged };
}
