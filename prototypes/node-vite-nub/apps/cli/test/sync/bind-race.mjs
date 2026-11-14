// Issue #35 probe: the first-bind race. Each iteration starts two `sync run` processes in the same tick,
// with two fresh state directories, on
//   same-root: one enrolled root, or
//   nested:    an enrolled root A and an enrolled A/sub.
// Exactly one may run; the other must be refused with exit 78. Exits 1 if any iteration admits two or none.
// Usage: node bind-race.mjs [iterations per variant, default 200]
//   OS_CLI and SYNC_CASES_DIR as in sync-cases.mjs. Both processes share one scratch HOME, so they share
//   the bind lock under HOME (~/.local/state/os/sync-bind.sqlite).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import * as fs from 'node:fs';
import { createServer } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { identity, save } from '../../sync-prototype/lifecycle.mjs';
import { hash } from '../../sync-prototype/hub-commit.mjs';

const iterations = Number(process.argv[2] ?? 200);
const cliArgv = process.env.OS_CLI?.split(' ') ?? [
  process.execPath,
  fileURLToPath(new URL('../../src/cli.ts', import.meta.url)),
];
const scratch = fs.mkdtempSync(path.join(process.env.SYNC_CASES_DIR ?? os.tmpdir(), 'os-nix-desktop-race-'));
const env = { ...process.env, HOME: path.join(scratch, 'home') };

// TEST-ONLY enrollment, as in sync-cases.mjs.
function enroll(root) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'note.md'), 'base');
  save(root, 'baseline.json', { root: identity(root), revision: 1, hash: hash('seed') });
  save(root, 'outbox.json', { root: identity(root), entries: [] });
}
const server = createServer().listen(0, '127.0.0.1');
await once(server, 'listening');
const { port } = server.address();
server.close();

function start(config) {
  const child = spawn(cliArgv[0], [...cliArgv.slice(1), 'sync', 'run', '--config', config], {
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let output = '';
  child.stderr.on('data', chunk => (output += chunk));
  const exited = once(child, 'exit').then(([code]) => code);
  return { child, exited, output: () => output, running: () => output.includes('sync: running') };
}

async function iteration(variant, i) {
  const dir = path.join(scratch, `${variant}-${i}`);
  const token = path.join(dir, 'token');
  const roots =
    variant === 'same-root'
      ? [path.join(dir, 'root'), path.join(dir, 'root')]
      : [path.join(dir, 'a'), path.join(dir, 'a', 'sub')];
  for (const root of new Set(roots)) enroll(root);
  fs.writeFileSync(token, 'throwaway', { mode: 0o600 });
  const configs = ['sa', 'sb'].map((name, n) => {
    fs.mkdirSync(path.join(dir, name), { mode: 0o700 });
    const file = path.join(dir, `${name}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify({
        format: 'os-sync-settings/provisional-1',
        root: roots[n],
        state: path.join(dir, name),
        hub: { url: `http://127.0.0.1:${port}`, tokenFile: token },
        service: {
          systemdUnit: 'os-sync-race-absent.service',
          launchdLabel: 'dev.os.sync.race',
          launchdPlist: path.join(dir, 'none.plist'),
        },
      }),
    );
    return file;
  });
  const runs = configs.map(start);
  const settled = run => run.running() || run.child.exitCode !== null;
  const deadline = Date.now() + 15_000;
  while (!runs.every(settled)) {
    if (Date.now() > deadline)
      throw new Error(`${variant} ${i}: no outcome in 15 s: ${runs.map(r => r.output()).join(' | ')}`);
    await sleep(20);
  }
  const admitted = runs.filter(run => run.running()).length;
  const refusals = runs
    .filter(run => !run.running())
    .map(run => ({
      code: run.child.exitCode,
      reason: run.output().split('\n')[0].replaceAll(dir, '<dir>').slice(0, 160),
    }));
  for (const run of runs) run.child.kill('SIGTERM');
  await Promise.all(runs.map(run => run.exited));
  if (admitted !== 1)
    console.log(`${variant} ${i}: ${admitted} admitted\n${runs.map(run => run.output().trim()).join('\n')}`);
  fs.rmSync(dir, { recursive: true, force: true });
  return { admitted, refusals };
}

try {
  console.log(
    JSON.stringify({ cli: cliArgv.join(' '), node: process.version, platform: process.platform, iterations }),
  );
  const summary = {};
  for (const variant of ['same-root', 'nested']) {
    const tally = { two: 0, one: 0, none: 0, refusalExit: {}, reasons: {} };
    for (let i = 1; i <= iterations; i++) {
      const { admitted, refusals } = await iteration(variant, i);
      tally[['none', 'one', 'two'][admitted]]++;
      for (const { code, reason } of refusals) {
        tally.refusalExit[code] = (tally.refusalExit[code] ?? 0) + 1;
        tally.reasons[reason] = (tally.reasons[reason] ?? 0) + 1;
      }
    }
    summary[variant] = tally;
    console.log(`${variant}: ${JSON.stringify(tally)}`);
  }
  assert(
    Object.values(summary).every(
      tally => tally.two === 0 && tally.none === 0 && Object.keys(tally.refusalExit).join() === '78',
    ),
    'every iteration must admit exactly one run and refuse the other with exit 78',
  );
  console.log('BIND_RACE_PASSED');
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
