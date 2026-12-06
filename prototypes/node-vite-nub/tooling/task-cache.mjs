// Gate 5: Vite Task ordering, invalidation, restored outputs, env handling, uncached side
// effects and persistent-task shutdown, all through `vp run`. Run from the probe root inside
// `nix develop`: `node tooling/task-cache.mjs <log-dir>`. It clears the task cache, edits
// sources temporarily (restored in `finally`) and writes one log per `vp run`.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  appendFileSync,
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import root from '../vite.config.ts';
import api from '../apps/api/vite.config.ts';
import cli from '../apps/cli/vite.config.ts';

const logs = resolve(process.argv[2] ?? assert.fail('usage: node tooling/task-cache.mjs <log-dir>'));
mkdirSync(logs, { recursive: true });
const vpBin = resolve('node_modules/.bin/vp');
const cacheDir = 'node_modules/.vite/task-cache';
const scratch = mkdtempSync(join(tmpdir(), 'os-probe-task-cache-'));
// Task ids as `vp run` accepts them from the root: root tasks by name, package tasks as pkg#task.
const rootName = JSON.parse(readFileSync('package.json', 'utf8')).name;
const cached = [
  'typecheck',
  'static',
  'test',
  '@probe/api#test',
  'web:sync',
  'web:check',
  'web:build',
  '@probe/cli#build',
  '@probe/api#build',
];
const kit = ['web:sync', 'web:check', 'web:build'];
const builds = ['web:build', '@probe/cli#build', '@probe/api#build'];
const outputs = ['apps/web/build', 'apps/web/.svelte-kit/output', 'apps/cli/.crust', 'apps/api/dist'];
const artifacts = [
  'apps/api/dist/main.mjs',
  'apps/api/dist/migrations/20261108065341_probe_records/migration.sql',
  'apps/web/build/index.js',
  'apps/web/build/client/_app/version.json',
  'apps/cli/.crust/root/bin/stack-probe.js',
  'apps/cli/.crust/root/skills/stack-probe/SKILL.md',
  'apps/cli/.crust/root/skills/stack-probe/commands/set.md',
  'apps/cli/.crust/artifacts/skills/stack-probe/SKILL.md',
];
// Synthetic secrets: only the root `passthrough` task declares PROBE_CACHE_TOKEN (untracked);
// no task declares the other name, so it reaches none. Every value used is checked below.
const secretValues = [];
const secretEnv = () => {
  const env = { PROBE_CACHE_TOKEN: `tok-${randomUUID()}`, PROBE_CACHE_SECRET: `sec-${randomUUID()}` };
  secretValues.push(...Object.values(env));
  return env;
};
let secrets = secretEnv();
const base = { ...process.env };
delete base.PROBE_RELEASE;

let step = 0;
function log(name, text) {
  const file = join(logs, `${String(++step).padStart(2, '0')}-${name}.log`);
  writeFileSync(file, text);
  return file;
}
function statusOf(result) {
  if (result.CacheHit) return 'hit';
  const status = result.Spawned?.cache_status;
  if (!result.Spawned?.outcome?.Success) return `failed ${JSON.stringify(result)}`;
  if (status === 'Disabled') return 'disabled';
  if (status?.Miss) return `miss ${JSON.stringify(status.Miss)}`;
  return JSON.stringify(result);
}
// One `vp run`; returns { task: status } from the runner's own summary, in run order.
function vp(name, args, extra = {}) {
  const env = { ...base, ...secrets, ...extra };
  const result = spawnSync(vpBin, ['run', ...args], { env, encoding: 'utf8', maxBuffer: 64 << 20 });
  const summary = JSON.parse(readFileSync(globSync(`${cacheDir}/v*/last-summary.json`)[0], 'utf8'));
  const status = Object.fromEntries(
    summary.tasks.map(task => [
      task.package_name === rootName ? task.task_name : `${task.package_name}#${task.task_name}`,
      statusOf(task.result),
    ]),
  );
  const shown = Object.entries(extra).map(([key, value]) => `${key}=${key.includes('TOKEN') ? '<synthetic>' : value} `);
  const file = log(
    name,
    `$ ${shown.join('')}vp run ${args.join(' ')}\n` +
      '# secrets: PROBE_CACHE_TOKEN and PROBE_CACHE_SECRET set to synthetic values (not shown)\n' +
      `${result.stdout}${result.stderr}\n# per-task cache status (last-summary.json):\n` +
      Object.entries(status)
        .map(([task, value]) => `${task}: ${value}`)
        .join('\n') +
      `\nexit ${result.status}\n`,
  );
  assert.equal(result.status, 0, `${name}: vp run failed, see ${file}`);
  return status;
}
function expect(status, tasks, predicate, label) {
  for (const task of tasks) assert(predicate(status[task] ?? 'absent'), `${label}: ${task} was ${status[task]}`);
}
const hit = value => value === 'hit';
const miss = text => value => value.startsWith('miss') && (!text || value.includes(text));
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const release = () => JSON.parse(readFileSync('apps/web/build/client/_app/version.json', 'utf8')).version;

// Temporary source edits, restored even when an assertion fails.
const originals = new Map();
function edit(file, change) {
  if (!originals.has(file)) originals.set(file, existsSync(file) ? readFileSync(file) : null);
  change();
}
function restore(file) {
  const content = originals.get(file);
  if (content === null) rmSync(file, { force: true });
  else writeFileSync(file, content);
  originals.delete(file);
}
const report = [];

try {
  // Config: apps/api and apps/cli tasks live in their own vite.config.ts; the root keeps its own
  // checks, the tooling tests, the aggregates, the two fixtures and (temporary exception
  // while apps/web keeps the TS6 companion) the apps/web tasks. Uncached work is either a task with
  // `cache: false` or a package script (Vite Task caches scripts only when run.cache enables it).
  const tasks = { root: root.run.tasks, api: api.run.tasks, cli: cli.run.tasks };
  assert.deepEqual(Object.keys(tasks.root).sort(), [
    'build',
    'ci',
    'passthrough',
    'side-effect',
    'static',
    'test',
    'typecheck',
    'web:build',
    'web:check',
    'web:sync',
    'web:test',
  ]);
  assert.equal(root.run.cache, undefined, 'scripts stay uncached (default run.cache.scripts: false)');
  for (const task of [
    tasks.root['side-effect'],
    tasks.root['web:test'],
    tasks.api['test:artifact'],
    tasks.cli['test:artifact'],
  ])
    assert.equal(task.cache, false);
  const scripts = dir => JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')).scripts ?? {};
  for (const [dir, names] of [
    ['apps/api', ['dev', 'migrate', 'test:runtime', 'test:runner']],
    ['apps/cli', ['dev', 'test:runtime', 'test:runner']],
    ['packages/db', ['generate']],
  ])
    for (const name of names) assert(scripts(dir)[name], `${dir} script ${name}`);
  for (const [dir, own] of [
    ['apps/api', tasks.api],
    ['apps/cli', tasks.cli],
  ])
    for (const name of Object.keys(own)) assert(!scripts(dir)[name], `${dir}: ${name} is a task, not a script`);
  // Each apps/web command is defined once, in the root task.
  assert.deepEqual(Object.keys(scripts('apps/web')), ['start']);
  assert(!readFileSync('apps/web/vite.config.ts', 'utf8').includes('run:'), 'apps/web defines no tasks');
  for (const name of cached) {
    const [pkg, task] = name.includes('#') ? name.split('#') : ['root', name];
    assert.notEqual(tasks[pkg.replace('@probe/', '')][task].cache, false, `${name} must be cached`);
  }
  assert.deepEqual(tasks.root['web:check'].dependsOn, ['web:sync']);
  assert.deepEqual(tasks.root['web:build'].dependsOn, ['web:check']);
  assert.deepEqual(tasks.root['web:test'].dependsOn, ['web:build', '@probe/api#build']);
  assert.deepEqual(tasks.cli['test:artifact'].dependsOn, ['build']);
  assert.deepEqual(tasks.api['test:artifact'].dependsOn, ['build']);
  for (const dir of readdirSync('packages')) {
    assert(!scripts(`packages/${dir}`).build, `packages/${dir} is source-only (no build script)`);
    assert(!existsSync(`packages/${dir}/vite.config.ts`), `packages/${dir} defines no tasks`);
  }
  report.push(
    `config: root tasks ${Object.keys(tasks.root).join(', ')}; @probe/api and @probe/cli tasks in their configs; ` +
      `${cached.length} cached; uncached tasks and package scripts; ordering edges incl. web:test > @probe/api#build; no package builds`,
  );

  // Cold: every cached task runs; Kit generation, check and build run in that order.
  spawnSync(vpBin, ['cache', 'clean'], { stdio: 'inherit' });
  for (const dir of outputs) rmSync(dir, { recursive: true, force: true });
  const cold = vp('cold', ['ci']);
  expect(cold, cached, miss('NotFound'), 'cold');
  const order = Object.keys(cold);
  assert(order.indexOf('web:sync') < order.indexOf('web:check'));
  assert(order.indexOf('web:check') < order.indexOf('web:build'));
  assert.equal(release(), 'dev');
  report.push(`cold: ${cached.length}/${cached.length} miss; order ${order.join(' > ')}`);

  // The first outputs change directory listings that tsc, vp check and Kit scan: one more miss.
  const settle = vp('settle', ['ci']);
  expect(vp('warm', ['ci']), cached, hit, 'warm');
  report.push(
    `settle: ${Object.keys(settle)
      .filter(task => settle[task] !== 'hit')
      .join(', ')} miss on new output dirs; warm: ${cached.length}/${cached.length} hit`,
  );

  // Restore: deleted web build, API dist, CLI package and generated skills come back from the cache.
  const before = Object.fromEntries(artifacts.map(file => [file, hash(file)]));
  for (const dir of outputs) rmSync(dir, { recursive: true, force: true });
  const restored = vp('restore', ['ci']);
  expect(restored, [...builds, 'test', '@probe/api#test'], hit, 'restore');
  for (const file of artifacts) assert.equal(hash(file), before[file], `${file} restored byte-identical`);
  const copy = join(scratch, 'cli');
  cpSync('apps/cli/.crust/root', copy, { recursive: true });
  const help = spawnSync(process.execPath, [join(copy, 'bin/stack-probe.js'), '--help'], {
    cwd: scratch,
    env: { PATH: process.env.PATH, HOME: scratch },
    encoding: 'utf8',
  });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /stack-probe/);
  vp('restore-settle', ['ci']);
  expect(vp('restore-warm', ['ci']), cached, hit, 'after restore');
  report.push(
    `restore: ${builds.join(', ')} hit, ${artifacts.length} artifact files byte-identical, restored CLI --help exit 0; ` +
      `listing misses: ${Object.keys(restored)
        .filter(task => restored[task] !== 'hit')
        .join(', ')}`,
  );

  // Transitive source: packages/counter reaches the web, CLI and API builds and the checks.
  const counter = 'packages/counter/src/http.ts';
  edit(counter, () => appendFileSync(counter, '// task-cache transitive probe\n'));
  const transitive = vp('transitive-edit', ['ci']);
  const reaches = ['typecheck', 'static', 'web:check', ...builds];
  expect(transitive, reaches, miss('counter/src/http.ts'), 'edit');
  expect(transitive, ['web:sync', 'test', '@probe/api#test'], hit, 'edit');
  restore(counter);
  vp('transitive-revert', ['ci']);
  expect(vp('transitive-warm', ['ci']), cached, hit, 'after revert');
  report.push(`transitive edit: ${reaches.join(', ')} miss on counter/src/http.ts`);

  // New input file: a new route is picked up through Kit's directory scan.
  const others = ['typecheck', 'test', '@probe/api#test', '@probe/cli#build', '@probe/api#build'];
  const route = 'apps/web/src/routes/task-cache-probe/+page.svelte';
  edit(route, () => {
    mkdirSync('apps/web/src/routes/task-cache-probe', { recursive: true });
    writeFileSync(route, '<p>task cache probe</p>\n');
  });
  const added = vp('new-file', ['ci']);
  expect(added, kit, miss(), 'new file');
  expect(added, others, hit, 'new file');
  restore(route);
  rmSync('apps/web/src/routes/task-cache-probe', { recursive: true, force: true });
  vp('new-file-revert', ['ci']);

  // Missing input file: a removed route invalidates the Kit tasks.
  const other = 'apps/web/src/routes/other/+page.svelte';
  edit(other, () => renameSync(other, join(scratch, 'other.svelte')));
  const removed = vp('missing-file', ['ci']);
  expect(removed, kit, miss(), 'missing file');
  expect(removed, others, hit, 'missing file');
  restore(other);
  vp('missing-file-revert', ['ci']);
  expect(vp('files-warm', ['ci']), cached, hit, 'after file reverts');
  report.push(`new route: ${kit.join(', ')} miss; removed route: same; ${others.join(', ')} hit`);

  // Root configuration: the root vite.config.ts holds the Oxfmt/Oxlint and tooling test settings
  // (and tsc reads it through tooling/task-cache.mjs); the tasks that load it miss. Package tasks
  // load their own config, so they hit.
  edit('vite.config.ts', () => appendFileSync('vite.config.ts', '// task-cache root config probe\n'));
  const rootConfig = vp('root-config-edit', ['ci']);
  const rootReaders = ['typecheck', 'static', 'test'];
  expect(rootConfig, rootReaders, miss('vite.config.ts'), 'root config');
  expect(rootConfig, ['@probe/api#test', ...kit, '@probe/cli#build', '@probe/api#build'], hit, 'root config');
  restore('vite.config.ts');
  vp('root-config-revert', ['ci']);
  expect(vp('root-config-warm', ['ci']), cached, hit, 'after root config revert');
  report.push(
    `root vite.config.ts edit: ${rootReaders.join(', ')} miss, the others hit (` +
      Object.entries(rootConfig)
        .map(([task, value]) => `${task} ${value.split(' ')[0]}`)
        .join(', ') +
      ')',
  );

  // Package manifest: apps/api/package.json decides what `vp pack` inlines and keeps external.
  const manifest = 'apps/api/package.json';
  edit(manifest, () =>
    writeFileSync(
      manifest,
      readFileSync(manifest, 'utf8').replace('"private": true,', '"private": true,\n  "description": "probe",'),
    ),
  );
  const manifestEdit = vp('package-manifest-edit', ['ci']);
  expect(manifestEdit, ['@probe/api#build'], miss('apps/api/package.json'), 'package manifest');
  expect(manifestEdit, ['web:build', '@probe/cli#build'], hit, 'package manifest');
  restore(manifest);
  vp('package-manifest-revert', ['ci']);
  expect(vp('package-manifest-warm', ['ci']), cached, hit, 'after manifest revert');
  report.push(
    `apps/api/package.json edit: @probe/api#build miss (` +
      Object.entries(manifestEdit)
        .map(([task, value]) => `${task} ${value.split(' ')[0]}`)
        .join(', ') +
      ')',
  );

  // Toolchain identity: flake.lock pins the Nix Node/pnpm, which file tracking cannot see.
  edit('flake.lock', () => appendFileSync('flake.lock', '\n'));
  expect(vp('toolchain-edit', ['ci']), cached, miss('flake.lock'), 'flake.lock');
  restore('flake.lock');
  vp('toolchain-revert', ['ci']);
  expect(vp('toolchain-warm', ['ci']), cached, hit, 'after flake.lock revert');
  report.push(`flake.lock edit: ${cached.length}/${cached.length} miss`);

  // Declared output-affecting env: PROBE_RELEASE becomes Kit's version name.
  const r2 = vp('env-release', ['ci'], { PROBE_RELEASE: 'r2' });
  const nonKit = ['typecheck', 'static', 'test', '@probe/api#test', '@probe/cli#build', '@probe/api#build'];
  expect(r2, ['web:build'], miss('PROBE_RELEASE'), 'release env');
  expect(r2, nonKit, hit, 'release env');
  assert.equal(release(), 'r2');
  expect(vp('env-release-again', ['ci'], { PROBE_RELEASE: 'r2' }), cached, hit, 'same release');
  vp('env-release-unset', ['ci']);
  assert.equal(release(), 'dev');
  report.push('PROBE_RELEASE=r2: web:build miss, version.json r2; same value hits; unset rebuilds dev');

  // Undeclared secret: Vite Task does not pass it to tasks, so rotating it invalidates nothing,
  // Kit tasks included (Kit's whole-environment loadEnv query is not fingerprinted).
  secrets = secretEnv();
  expect(vp('secret-rotated', ['ci']), cached, hit, 'secret rotation');
  report.push(`secret rotation: ${cached.length}/${cached.length} hit`);

  // Declared untracked secret: the task sees it (the fixture fails otherwise) and rotating it
  // is still a hit.
  expect(vp('passthrough', ['passthrough']), ['passthrough'], miss(), 'passthrough first run');
  secrets = secretEnv();
  expect(vp('passthrough-rotated', ['passthrough']), ['passthrough'], hit, 'passthrough rotation');
  report.push('passthrough: declared untracked secret present in the task, undeclared one absent; rotation hit');

  // No secret value in the task cache (database, summaries, decompressed output archives) or
  // in any build artifact; no credential-shaped content either.
  const blobs = [];
  for (const file of globSync(`${cacheDir}/**/*`, { withFileTypes: true }).filter(entry => entry.isFile())) {
    const path = join(file.parentPath, file.name);
    const bytes = readFileSync(path);
    blobs.push([path, path.endsWith('.zst') ? zstdDecompressSync(bytes) : bytes]);
  }
  for (const dir of outputs)
    for (const file of globSync(`${dir}/**/*`, { withFileTypes: true }).filter(entry => entry.isFile()))
      blobs.push([join(file.parentPath, file.name), readFileSync(join(file.parentPath, file.name))]);
  const credential = /-----BEGIN [A-Z ]*PRIVATE KEY-----|_authToken|AKIA[0-9A-Z]{16}|postgres:\/\/[^@\s]+:[^@\s]+@/;
  const archives = blobs.filter(([path]) => path.endsWith('.zst')).length;
  for (const [path, bytes] of blobs) {
    for (const value of secretValues) assert(!bytes.includes(value), `secret value found in ${path}`);
    assert(!credential.test(bytes.toString('latin1')), `credential-shaped content in ${path}`);
  }
  report.push(
    `scan: ${secretValues.length} secret values and credential patterns absent from ${blobs.length} files (${archives} decompressed archives)`,
  );

  // Uncached side effect: both runs execute.
  const trace = join(scratch, 'side-effects.log');
  for (const name of ['side-effect-1', 'side-effect-2'])
    expect(vp(name, ['side-effect'], { PROBE_EFFECT_LOG: trace }), ['side-effect'], v => v === 'disabled', name);
  assert.equal(readFileSync(trace, 'utf8'), 'executed\nexecuted\n');
  report.push('side-effect: 2 runs, 2 executions, cache disabled');

  // One Vite+ core per process in the web tasks run through `vp run` (cache bypassed so they execute).
  const loaded = join(scratch, 'loaded.jsonl');
  const hook = resolve('tooling/record-loaded.mjs');
  vp('web-identity', ['--no-cache', 'web:build'], {
    NODE_OPTIONS: `--import ${hook}`,
    PROBE_LOADED_LOG: loaded,
  });
  const records = readFileSync(loaded, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  log('web-identity-records', records.map(record => JSON.stringify(record)).join('\n') + '\n');
  // The runner itself reads the root vite.config.ts with the root (TS7-context) core.
  const runner = record => record.argv[0].endsWith('/vite-plus/bin/vp') && record.argv[1] === 'run';
  const webCores = new Set(records.filter(record => !runner(record)).flatMap(record => record.core));
  for (const record of records) assert.equal(record.core.length, 1, `cores in ${record.argv.join(' ')}`);
  assert.equal(webCores.size, 1, [...webCores].join(', '));
  assert.match([...webCores][0], /typescript@6/);
  report.push(
    `web identity: ${records.length} processes, one core each; all web task processes share ${[...webCores][0]}`,
  );

  // Persistent dev task through `vp run`: SIGINT to the process group (terminal Ctrl-C).
  const marker = `task-cache-${randomUUID()}`;
  const dev = spawn(vpBin, ['run', '@probe/api#dev'], {
    detached: true,
    env: { ...base, PORT: '0', PROBE_RUN_MARKER: marker },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  dev.stdout.on('data', chunk => (output += chunk));
  dev.stderr.on('data', chunk => (output += chunk));
  const exited = once(dev, 'exit');
  const deadline = Date.now() + 30_000;
  while (!/API_READY (\S+)/.test(output)) {
    assert(Date.now() < deadline && dev.exitCode === null, `@probe/api#dev did not start: ${output}`);
    await new Promise(r => setTimeout(r, 100));
  }
  const url = output.match(/API_READY (\S+)/)[1];
  const alive = () =>
    readdirSync('/proc')
      .filter(pid => /^\d+$/.test(pid))
      .filter(pid => {
        try {
          return readFileSync(`/proc/${pid}/environ`, 'latin1').includes(marker);
        } catch {
          return false;
        }
      });
  const running = alive().length;
  // Observation only: a SIGINT to the `vp` PID alone is not forwarded to the task.
  process.kill(dev.pid, 'SIGINT');
  await new Promise(r => setTimeout(r, 2000));
  const afterPidOnly = { vpRunning: dev.exitCode === null && dev.signalCode === null, marked: alive().length };
  process.kill(-dev.pid, 'SIGINT');
  const timer = setTimeout(() => process.kill(-dev.pid, 'SIGKILL'), 15_000);
  const [code, signal] = await exited;
  clearTimeout(timer);
  await new Promise(r => setTimeout(r, 500));
  const left = alive();
  const portClosed = await fetch(url).then(
    () => false,
    () => true,
  );
  log(
    'dev-sigint',
    `$ PORT=0 vp run @probe/api#dev   (detached: own process group)\n# processes carrying the run marker while ready: ${running}\n` +
      `# after SIGINT to the vp PID only (2 s): ${JSON.stringify(afterPidOnly)}\n# then SIGINT to the process group\n` +
      `${output}\n# vp exit code ${code}, signal ${signal}; port closed: ${portClosed}; marked processes left: ${left.length}\nexit ${code}\n`,
  );
  assert.match(output, /API_STOPPED/);
  assert(portClosed, 'port still open');
  assert.deepEqual(left, [], 'processes left behind');
  report.push(
    `dev SIGINT (process group): API_STOPPED, vp exit ${code ?? signal}, port closed, 0 processes left; ` +
      `SIGINT to the vp PID only: vp still running ${afterPidOnly.vpRunning}`,
  );

  log('summary', report.join('\n') + '\nTASK_CACHE_CHECKS_PASSED\n');
  console.log(report.join('\n') + '\nTASK_CACHE_CHECKS_PASSED');
} finally {
  for (const file of originals.keys()) restore(file);
  rmSync('apps/web/src/routes/task-cache-probe', { recursive: true, force: true });
  rmSync(scratch, { recursive: true, force: true });
}
