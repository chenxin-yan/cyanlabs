// Sends SIGINT / SIGTERM to the pnpm PID of `pnpm run dev` (apps/api) and reports what ran and what is left.
import { spawn, execFileSync } from 'node:child_process';
const pgrep = mark => {
  try {
    return execFileSync('pgrep', ['-a', '-f', '--', mark], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};
for (const sig of ['SIGINT', 'SIGTERM']) {
  const mark = `--probe-run=pnpm-dev-${sig}-${process.pid}`;
  const c = spawn('pnpm', ['run', 'dev', mark], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let sent = false;
  c.stderr.on('data', d => (out += d));
  c.stdout.on('data', d => {
    out += d;
    if (out.includes('API_READY') && !sent) {
      sent = true;
      console.log(`processes before ${sig} (pnpm pid ${c.pid}):\n${pgrep(mark).split('\n').map(l => l.slice(0, 110)).join('\n')}`);
      c.kill(sig);
    }
  });
  const [code, signal] = await new Promise(r => c.on('exit', (a, b) => r([a, b])));
  await new Promise(r => setTimeout(r, 300));
  console.log(`${sig} -> pnpm: exit code=${code} signal=${signal}; survivors=${JSON.stringify(pgrep(mark))}\n${out}`);
}
