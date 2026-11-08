// Reports whether Node children started by a vpx-run script inherit the loader.
import { fork, spawn } from 'node:child_process';
import { once } from 'node:events';

const child = new URL('child.js', import.meta.url).pathname;
async function report(proc: ReturnType<typeof spawn>) {
  let out = '';
  proc.stdout!.on('data', chunk => {
    out += chunk;
  });
  await once(proc, 'exit');
  return JSON.parse(out);
}
const spawned = await report(spawn(process.execPath, [child], { stdio: ['ignore', 'pipe', 'inherit'] }));
const forked = await report(fork(child, { stdio: ['ignore', 'pipe', 'inherit', 'ipc'] }));
console.log(JSON.stringify({ parent: process.execArgv, spawned, forked }));
