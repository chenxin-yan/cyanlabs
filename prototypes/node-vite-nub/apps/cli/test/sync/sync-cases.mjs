// Issue #35 probe: `os sync run|status|up|down` as plain processes in a scratch directory.
// Usage: node sync-cases.mjs [--hub]
//   OS_CLI      the CLI argv (default: this Node on apps/cli/src/cli.ts; e.g. <nix out>/bin/os)
//   SYNC_CASES_DIR  parent of the scratch directory (default: the OS temp dir)
//   --hub       Linux only: also the cases against the Sync prototype's real hub; run inside
//               with-sync-hub.sh (scratch Postgres container) from a checkout with node_modules.
// Portable cases need only Node and the vendored prototype, so they run unchanged on the Mac.
// Every `sync run` refusal must exit 78 (SYNC_REFUSAL_EXIT); up/down errors exit 1.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import * as fs from 'node:fs';
import { createServer } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { identity, save } from '../../sync-prototype/lifecycle.mjs';
import { hash, json, request, sql, submit } from '../../sync-prototype/hub-commit.mjs';

const hubCases = process.argv.includes('--hub');
const cliArgv = process.env.OS_CLI?.split(' ') ?? [
  process.execPath,
  fileURLToPath(new URL('../../src/cli.ts', import.meta.url)),
];
const scratch = fs.mkdtempSync(path.join(process.env.SYNC_CASES_DIR ?? os.tmpdir(), 'os-nix-desktop-sync-'));
const at = (...parts) => path.join(scratch, ...parts);
// `sync run` keeps its per-user bind lock under HOME: a scratch HOME keeps it out of the real one.
// Podman (the hub cases' prototype child) still finds the user's containers through XDG_*.
const runEnv = {
  ...process.env,
  HOME: at('home'),
  XDG_DATA_HOME: process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'),
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'),
};
// No user-manager session for status/up/down unless a case asks for the real one.
fs.mkdirSync(at('no-session'));
const isolated = {
  ...runEnv,
  XDG_RUNTIME_DIR: at('no-session'),
  DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent',
};
const transcript = [];
const children = new Set();
const tokens = [];
const pass = message => console.log(`PASS ${message}`);

function run(args, env = isolated) {
  // A competitor that is wrongly admitted would run forever; the timeout turns that into a failure.
  const result = spawnSync(cliArgv[0], [...cliArgv.slice(1), ...args], { env, encoding: 'utf8', timeout: 20_000 });
  transcript.push(result.stdout, result.stderr);
  return result;
}
// sync run never calls the user manager; the hub child (podman) needs the real XDG_RUNTIME_DIR.
function start(config, env = runEnv) {
  const child = spawn(cliArgv[0], [...cliArgv.slice(1), 'sync', 'run', '--config', config], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  let output = '';
  child.stdout.on('data', chunk => (output += chunk));
  child.stderr.on('data', chunk => (output += chunk));
  child.output = () => output;
  const exited = once(child, 'exit').then(([code, signal]) => {
    children.delete(child);
    transcript.push(output);
    return { code, signal, output, at: performance.now() };
  });
  const waitFor = async text => {
    while (!output.includes(text)) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`exited before ${text}: ${output}`);
      await sleep(50);
    }
  };
  return { child, exited, waitFor, output: () => output };
}
async function stop(runner, signal = 'SIGTERM') {
  const sent = performance.now();
  runner.child.kill(signal);
  const result = await runner.exited;
  return { ...result, ms: Math.round(result.at - sent) };
}
function status(config) {
  const result = run(['sync', 'status', '--config', config]);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
async function until(check, what, ms = 15_000, describe = () => '') {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what} ${describe()}`);
    await sleep(100);
  }
}
const refused = (result, pattern, code = 78) => {
  assert.equal(result.status, code, result.stdout + result.stderr);
  assert.match(result.stderr, pattern);
};
// Every file's bytes under the given directories, for "left untouched" checks.
function tree(...dirs) {
  const files = {};
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir, { recursive: true })) {
      const file = path.join(dir, name);
      if (fs.lstatSync(file).isFile()) files[file] = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    }
  }
  return files;
}
const without = (files, ...names) =>
  Object.fromEntries(Object.entries(files).filter(([file]) => !names.includes(path.basename(file))));
const read = file => fs.readFileSync(file, 'utf8');
const entries = root => JSON.parse(read(path.join(root, 'outbox.json'))).entries;
async function closedPort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  return port;
}
// TEST-ONLY enrollment, mirroring the prototype harness's reset(): real enrollment is an open ADR-0004 condition.
function enroll(root) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'note.md'), 'base');
  save(root, 'baseline.json', { root: identity(root), revision: 1, hash: hash('seed') });
  save(root, 'outbox.json', { root: identity(root), entries: [] });
}
// One generated settings file plus a throwaway secret file it references (never real credentials).
async function configure(name, { root, state, url, prototypeHub, tokenMode = 0o600, extra = {} }) {
  const tokenFile = at(`${name}.token`);
  const token = `throwaway-${randomBytes(12).toString('hex')}`;
  tokens.push(token);
  fs.writeFileSync(tokenFile, token, { mode: tokenMode });
  fs.chmodSync(tokenFile, tokenMode);
  const settings = {
    format: 'os-sync-settings/provisional-1',
    root,
    state,
    hub: { url: url ?? `http://127.0.0.1:${await closedPort()}`, tokenFile, ...(prototypeHub ? { prototypeHub } : {}) },
    service: {
      systemdUnit: `os-sync-probe-absent-${process.pid}.service`,
      launchdLabel: `dev.os.sync.probe-absent-${process.pid}`,
      launchdPlist: at(`${name}.plist`),
    },
    ...extra,
  };
  const file = at(`${name}.json`);
  fs.writeFileSync(file, JSON.stringify(settings));
  return file;
}
function makeState(name) {
  const state = at(name);
  fs.mkdirSync(state);
  return state;
}

async function portable() {
  console.log(
    JSON.stringify({
      cli: cliArgv.join(' '),
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      kernel: os.release(),
      scratch,
    }),
  );

  // Settings and secret reference are validated before any state is touched.
  {
    const root = at('cfg-root');
    enroll(root);
    const state = makeState('cfg-state');
    const before = tree(root, state);
    refused(
      run(['sync', 'run', '--config', await configure('cfg-extra', { root, state, extra: { surprise: true } })]),
      /invalid settings .*excess property/s,
    );
    refused(
      run(['sync', 'run', '--config', await configure('cfg-relative', { root: 'relative/root', state })]),
      /is not absolute/,
    );
    refused(
      run(['sync', 'run', '--config', await configure('cfg-open-token', { root, state, tokenMode: 0o644 })]),
      /must be private to the user/,
    );
    assert.deepEqual(tree(root, state), before);
    pass('invalid settings and a group/world-readable secret file are refused before any state is touched');
  }

  // Help (and the skill extension it renders) never loads the replica or takes the lock.
  {
    const root = at('help-root');
    enroll(root);
    const state = makeState('help-state');
    const config = await configure('help', { root, state });
    const before = tree(root, state);
    for (const args of [
      ['--help'],
      ['sync', '--help'],
      ['sync', 'run', '--help', '--config', config],
      ['sync', 'status', '--help'],
    ]) {
      const result = run(args);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, '');
    }
    assert.match(run(['sync', '--help']).stdout, /run\n\s+status\n\s+up\n\s+down/);
    assert.deepEqual(tree(root, state), before);
    assert.deepEqual(fs.readdirSync(state), []);
    pass('help for the root, sync and sync run creates no lock, state or root file');
  }

  // sync run never enrolls.
  {
    const root = at('unenrolled-root');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'note.md'), 'mine');
    const state = makeState('unenrolled-state');
    refused(
      run(['sync', 'run', '--config', await configure('unenrolled', { root, state })]),
      /is not enrolled; sync run never enrolls/,
    );
    assert.deepEqual(fs.readdirSync(root).sort(), ['note.md']);
    assert(!fs.existsSync(path.join(state, 'identity.json')));
    pass('an unenrolled root is refused with an actionable error; nothing is written to it');
  }

  const root = at('atlas');
  enroll(root);
  const state = makeState('state');
  const config = await configure('main', { root, state });

  // First binding, offline from the start, then a second foreground run on the same root.
  const incumbent = start(config);
  await incumbent.waitFor('sync: running');
  await incumbent.waitFor('sync: hub unreachable');
  const live = await until(() => {
    const s = status(config);
    return s.lifecycle.observation === 'fresh' && s.pending.outbox === 1 && s;
  }, 'the first capture');
  assert.equal(live.lifecycle.state, 'running');
  // Linux: no user-manager session in this environment. macOS: no plist, so launchd is never queried.
  assert.equal(live.service.state, process.platform === 'darwin' ? 'absent' : 'unavailable');
  assert.equal(live.connection.state, 'unreachable');
  assert.equal(live.conflicts.count, 0);
  assert.equal(live.remoteHead.observation, 'unavailable');
  assert.equal(entries(root)[0].request.body, 'base');
  console.log(`status while running offline: ${JSON.stringify(live)}`);
  pass('status reports lifecycle, connection, release, pending, conflicts and an unavailable remote head separately');

  const bound = JSON.parse(read(path.join(state, 'identity.json')));
  assert.deepEqual(bound.root, {
    path: fs.realpathSync.native(root),
    dev: String(fs.statSync(root, { bigint: true }).dev),
    ino: String(fs.statSync(root, { bigint: true }).ino),
  });
  assert.equal(JSON.parse(read(path.join(root, '.os-sync-root.json'))).stateId, bound.stateId);
  // The lock's journal exists only while a run holds the lock.
  const steady = () => without(tree(root, state), 'status.json', 'lock.sqlite-journal');
  const before = steady();
  refused(run(['sync', 'run', '--config', config]), /held by another sync run; leaving it untouched/);
  pass('a second foreground run on the same root and state is refused');

  fs.symlinkSync(root, at('atlas-link'));
  fs.symlinkSync(state, at('state-link'));
  refused(
    run([
      'sync',
      'run',
      '--config',
      await configure('alias-both', { root: at('atlas-link'), state: at('state-link') }),
    ]),
    /held by another sync run/,
  );
  refused(
    run(['sync', 'run', '--config', await configure('alias-root', { root: at('atlas-link'), state })]),
    /held by another sync run/,
  );
  refused(
    run([
      'sync',
      'run',
      '--config',
      await configure('alias-new-state', { root: at('atlas-link'), state: makeState('state-2') }),
    ]),
    /bound to other replica state/,
  );
  assert.deepEqual(fs.readdirSync(at('state-2')), ['lock.sqlite']);
  pass('a symlinked root (with the same, a symlinked or a fresh state) is refused');

  const caseRoot = at('ATLAS');
  if (fs.existsSync(caseRoot)) {
    refused(
      run(['sync', 'run', '--config', await configure('case-both', { root: caseRoot, state: at('STATE') })]),
      /held by another sync run/,
    );
    refused(
      run([
        'sync',
        'run',
        '--config',
        await configure('case-new-state', { root: caseRoot, state: makeState('state-3') }),
      ]),
      /bound to other replica state/,
    );
    pass('case-insensitive filesystem: a different letter case of the root and state is refused');
  } else {
    refused(
      run(['sync', 'run', '--config', await configure('case-both', { root: caseRoot, state: at('STATE') })]),
      /is missing/,
    );
    pass('case-sensitive filesystem: a different letter case is a different, missing path and is refused');
  }

  // up/down act on the configured service only; a foreground run is not theirs to stop.
  for (const action of ['up', 'down'])
    refused(
      run(['sync', action, '--config', config]),
      process.platform === 'darwin' ? /is not installed/ : /no systemd user manager session/,
      1,
    );
  if (process.platform === 'linux') {
    // Read-only query of the real user manager for a unit name that does not exist.
    for (const action of ['up', 'down'])
      refused(
        run(['sync', action, '--config', config], process.env),
        /is not installed; enable Sync in Home Manager/,
        1,
      );
  }
  // A missing service-manager binary makes the service unavailable; status still answers.
  const noManager = run(['sync', 'status', '--config', config], { ...isolated, PATH: at('no-session') });
  assert.equal(noManager.status, 0, noManager.stderr);
  assert.equal(JSON.parse(noManager.stdout).service.state, process.platform === 'darwin' ? 'absent' : 'unavailable');
  assert.equal(incumbent.child.exitCode, null);
  pass(
    'sync up/down with no user session or no installed service fail with an actionable error and leave the foreground run alone; status works without systemctl on PATH',
  );

  const observed = status(config).lifecycle.ageMs;
  assert(observed <= 4000);
  assert.deepEqual(steady(), before, 'competitors changed the incumbent state');
  assert.equal(incumbent.child.exitCode, null, 'competitors killed the incumbent');
  pass('competitors left the incumbent running and its root/state bytes unchanged');

  const stopped = await stop(incumbent);
  assert.equal(stopped.code, 130, stopped.output);
  assert(stopped.ms < 2000, `stop took ${stopped.ms} ms`);
  assert.match(stopped.output, /sync: stopped; local work preserved/);
  assert.deepEqual(steady(), before);
  const after = status(config);
  assert.equal(after.lifecycle.state, 'stopped');
  assert.equal(after.pending.outbox, 1);
  assert.equal(entries(root)[0].request.body, 'base');
  pass(`SIGTERM with pending work and no hub: exit 130 in ${stopped.ms} ms, pending capture preserved byte for byte`);

  // External SIGKILL: no clean stop is claimed; status goes stale; the kernel released the lock.
  const killed = start(config);
  await killed.waitFor('sync: running');
  await until(() => status(config).lifecycle.state === 'running', 'running');
  const crash = await stop(killed, 'SIGKILL');
  assert.equal(crash.signal, 'SIGKILL');
  const stale = await until(
    () => {
      const s = status(config);
      return s.lifecycle.observation === 'stale' && s;
    },
    'a stale observation',
    10_000,
  );
  assert.equal(stale.lifecycle.state, 'unknown');
  assert.equal(stale.lifecycle.lastReported, 'running');
  assert.equal(stale.pending.outbox, 1);
  pass(`after SIGKILL status reports a stale observation (age ${stale.lifecycle.ageMs} ms), not a running replica`);
  const restarted = start(config);
  await restarted.waitFor('sync: running');
  assert.equal((await stop(restarted, 'SIGINT')).code, 130);
  pass('restart after SIGKILL acquires the lock the kernel released; SIGINT stops it with exit 130');

  // Same state, different root.
  const other = at('atlas-other');
  enroll(other);
  refused(
    run(['sync', 'run', '--config', await configure('other-root', { root: other, state })]),
    /belongs to root .* is a different, moved or replaced directory/,
  );
  pass('the bound state with a different root is refused');

  // Overlapping roots, both directions.
  const inner = path.join(root, 'inner');
  enroll(inner);
  refused(
    run(['sync', 'run', '--config', await configure('inner', { root: inner, state: makeState('state-inner') })]),
    /is inside bound root/,
  );
  const outer = at('outer');
  enroll(path.join(outer, 'nested'));
  const nestedState = makeState('state-nested');
  const nested = start(await configure('nested', { root: path.join(outer, 'nested'), state: nestedState }));
  await nested.waitFor('sync: running');
  assert.equal((await stop(nested)).code, 130);
  enroll(outer);
  refused(
    run(['sync', 'run', '--config', await configure('outer', { root: outer, state: makeState('state-outer') })]),
    /contains bound root/,
  );
  fs.rmSync(inner, { recursive: true });
  pass('a root inside a bound root and a root containing a bound root are both refused');

  // Missing root, missing state, replaced root: refuse, never re-enroll.
  const snapshot = tree(root, state);
  fs.renameSync(root, at('atlas-away'));
  refused(run(['sync', 'run', '--config', config]), /root .* is missing; refusing to start or re-enroll/);
  fs.renameSync(at('atlas-away'), root);
  fs.renameSync(path.join(state, 'identity.json'), at('identity-away.json'));
  refused(
    run(['sync', 'run', '--config', config]),
    /identity.json is missing; refusing to re-enroll or create fresh state/,
  );
  assert(!fs.existsSync(path.join(state, 'identity.json')));
  fs.renameSync(at('identity-away.json'), path.join(state, 'identity.json'));
  fs.renameSync(state, at('state-away'));
  refused(run(['sync', 'run', '--config', config]), /replica state directory .* is missing/);
  assert(!fs.existsSync(state));
  fs.renameSync(at('state-away'), state);
  assert.deepEqual(tree(root, state), snapshot);
  fs.renameSync(root, at('atlas-moved'));
  enroll(root);
  refused(run(['sync', 'run', '--config', config]), /is a different, moved or replaced directory/);
  fs.rmSync(root, { recursive: true });
  fs.renameSync(at('atlas-moved'), root);
  pass(
    'missing root, missing state identity, missing state directory and a replaced root are refused; nothing is recreated',
  );

  // Each half of the root-identity check, on its own root (review N1: each has a mutant that admits its case).
  {
    const idRoot = at('id-root');
    enroll(idRoot);
    const idState = makeState('id-state');
    const idConfig = await configure('id', { root: idRoot, state: idState });
    const first = start(idConfig);
    await first.waitFor('sync: running');
    assert.equal((await stop(first)).code, 130);

    // The recorded path must still resolve to the bound root: renaming the root and its settings is refused.
    const renamed = at('id-root-renamed');
    fs.renameSync(idRoot, renamed);
    const kept = tree(renamed, idState);
    refused(
      run(['sync', 'run', '--config', await configure('id-renamed', { root: renamed, state: idState })]),
      /is a different, moved or replaced directory/,
    );
    assert.deepEqual(tree(renamed, idState), kept);
    fs.renameSync(renamed, idRoot);
    pass('a renamed root whose settings follow it is refused: the recorded path no longer resolves to the bound root');

    // Same inode, other device number: what an APFS remount at boot looks like (fixture: the recorded device is edited).
    const idFile = path.join(idState, 'identity.json');
    const v1 = read(idFile);
    const recorded = JSON.parse(v1);
    fs.writeFileSync(
      idFile,
      JSON.stringify({ ...recorded, root: { ...recorded.root, dev: String(BigInt(recorded.root.dev) + 1n) } }),
    );
    refused(run(['sync', 'run', '--config', idConfig]), /is a different, moved or replaced directory/);
    fs.writeFileSync(idFile, v1);
    pass('the same inode with a different recorded device number is refused (device half of the identity check)');

    // A bound state whose root marker now names another replica state.
    fs.rmSync(path.join(idRoot, '.os-sync-root.json'));
    const other = start(await configure('id-other', { root: idRoot, state: makeState('id-state-other') }));
    await other.waitFor('sync: running');
    assert.equal((await stop(other)).code, 130);
    refused(run(['sync', 'run', '--config', idConfig]), /is bound to other replica state/);
    pass('a bound state is refused when the root marker names another replica state');
  }

  // An older build refuses newer local state without changing it (the newer state is a fixture).
  const identityFile = path.join(state, 'identity.json');
  fs.writeFileSync(identityFile, JSON.stringify({ ...JSON.parse(read(identityFile)), stateFormat: 2 }));
  const newer = tree(root, state);
  refused(
    run(['sync', 'run', '--config', config]),
    /format 2, newer than this build supports \(1\); install the matching release; nothing was changed/,
  );
  assert.deepEqual(tree(root, state), newer);
  fs.writeFileSync(identityFile, JSON.stringify({ ...JSON.parse(read(identityFile)), stateFormat: 1 }));
  pass('newer local state is refused before any write; every byte stays');

  // SIGKILL during a local write, at the prototype's own checkpoints, then restart.
  for (const fault of ['capture-written', 'capture-recorded']) {
    const faultRoot = at(`fault-${fault}`);
    enroll(faultRoot);
    fs.writeFileSync(path.join(faultRoot, 'note.md'), 'edit-1');
    const faultConfig = await configure(`fault-${fault}`, {
      root: faultRoot,
      state: makeState(`fault-${fault}-state`),
    });
    const crashed = start(faultConfig, { ...runEnv, OS_SYNC_PROBE_FAULT: fault });
    const result = await crashed.exited;
    assert.equal(result.signal, 'SIGKILL', result.output);
    fs.writeFileSync(path.join(faultRoot, 'note.md'), 'edit-2');
    if (fault === 'capture-written') {
      assert.deepEqual(entries(faultRoot), []);
      assert(fs.existsSync(path.join(faultRoot, 'outbox.json.next')));
    } else
      assert.deepEqual(
        entries(faultRoot).map(entry => entry.request.body),
        ['edit-1'],
      );
    const again = start(faultConfig);
    await again.waitFor('sync: running');
    await until(() => status(faultConfig).lifecycle.state === 'running', 'running after recovery');
    assert.equal((await stop(again)).code, 130);
    const bodies = entries(faultRoot).map(entry => entry.request.body);
    assert.deepEqual(bodies, fault === 'capture-written' ? ['edit-2'] : ['edit-1']);
    assert.equal(read(path.join(faultRoot, 'note.md')), 'edit-2');
    pass(
      fault === 'capture-written'
        ? 'SIGKILL after the outbox temp write: no acknowledged record; restart captures the current bytes'
        : 'SIGKILL after the outbox publish: restart keeps the frozen capture once and the newer save in place',
    );
  }
}

async function hub() {
  assert.equal(process.platform, 'linux');
  const apiMain = fileURLToPath(new URL('../../../api/src/main.ts', import.meta.url));
  const counts = () =>
    sql('SELECT (SELECT count(*) FROM revisions), (SELECT count(*) FROM receipts), (SELECT count(*) FROM conflicts);');
  const head = () => json('SELECT row_to_json(h) FROM head h;');
  async function api(port, releaseName) {
    const child = spawn(process.execPath, [apiMain], {
      env: { ...process.env, PORT: String(port), PROBE_RELEASE: releaseName },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    children.add(child);
    let output = '';
    child.stdout.on('data', chunk => (output += chunk));
    while (!output.includes('API_READY')) await sleep(50);
    return async () => {
      child.kill('SIGTERM');
      await once(child, 'exit');
      children.delete(child);
    };
  }
  async function fresh(name) {
    sql(read(new URL('../../sync-prototype/hub-commit.sql', import.meta.url)));
    const hubDir = at(`${name}-hub`);
    fs.mkdirSync(path.join(hubDir, 'atlas'), { recursive: true });
    fs.mkdirSync(path.join(hubDir, 'objects'));
    submit(hubDir, request('seed', 0, 'seed'));
    const root = at(`${name}-root`);
    enroll(root);
    const port = await closedPort();
    const config = await configure(name, {
      root,
      state: makeState(`${name}-state`),
      url: `http://127.0.0.1:${port}`,
      prototypeHub: hubDir,
    });
    return { root, hubDir, port, config };
  }
  const dropSchema = () => sql('DROP SCHEMA probe CASCADE;');
  console.log(JSON.stringify({ hub: sql('SELECT version();') }));

  // Hub unreachable at start, reachable later, then gone again: no process exit.
  {
    const { root, port, config } = await fresh('reconnect');
    const runner = start(config);
    await runner.waitFor('sync: hub unreachable');
    await sleep(3000);
    const offline = status(config);
    assert.equal(offline.connection.state, 'unreachable');
    assert.equal(offline.pending.outbox, 1);
    assert.equal(runner.child.exitCode, null);
    assert.equal(counts(), '1|1|0');
    const stopApi = await api(port, '0.0.0');
    const caught = await until(
      () => {
        const s = status(config);
        return s.pending.outbox === 0 && s;
      },
      'submission after reconnect',
      15_000,
      () => JSON.stringify(status(config)) + runner.output(),
    );
    assert.equal(caught.connection.state, 'connected');
    assert.equal(caught.release.last.compatible, true);
    assert.equal(head().hash, hash('base'));
    assert.equal(counts(), '2|2|0');
    assert.equal(entries(root)[0].outcome.kind, 'accepted');
    await stopApi();
    await until(() => status(config).connection.state === 'unreachable', 'unreachable again');
    assert.equal(runner.child.exitCode, null);
    const stopped = await stop(runner);
    assert.equal(stopped.code, 130);
    assert.equal(
      stopped.output.match(/hub unreachable/g).length,
      2,
      'outage logged once per transition, not per retry',
    );
    pass(
      'hub down at start: process stays up with bounded backoff; when the API appears the prototype submits once (real hub)',
    );
    dropSchema();
  }

  // Mismatched CLI/API release: no remote mutation, local files stay editable, status says why.
  {
    const { root, port, config } = await fresh('mismatch');
    const stopApi = await api(port, '0.0.1');
    const runner = start(config);
    await runner.waitFor('remote synchronization paused');
    await sleep(2000);
    fs.writeFileSync(path.join(root, 'note.md'), 'edited while paused');
    await sleep(1000);
    const paused = status(config);
    assert.equal(paused.connection.state, 'connected');
    assert.equal(paused.release.last.compatible, false);
    assert.match(
      paused.release.last.reason,
      /API release 0.0.1 differs from CLI release 0.0.0; remote synchronization paused/,
    );
    assert.equal(paused.pending.outbox, 1);
    assert.equal(paused.pending.workingFileDiffersFromBaseline, true);
    assert.equal(counts(), '1|1|0');
    assert.equal(head().hash, hash('seed'));
    assert.equal(entries(root)[0].outcome, null);
    assert.equal(read(path.join(root, 'note.md')), 'edited while paused');
    assert.equal((await stop(runner)).code, 130);
    await stopApi();
    pass(
      'mismatched release: zero hub revisions/receipts/conflicts added, the working file stays editable, status reports the reason',
    );
    dropSchema();
  }

  // Offline SIGTERM with a real hub conflict and an uncaptured newer save.
  {
    const { root, hubDir, port, config } = await fresh('conflict');
    const stopApi = await api(port, '0.0.0');
    const runner = start(config);
    // One read of the outbox: the first capture must exist and be settled before another replica writes.
    await until(
      () =>
        entries(root)
          .map(entry => entry.settled)
          .join() === 'true',
      'first acceptance',
    );
    submit(hubDir, request('remote', 2, 'hub!')); // another replica's accepted revision
    fs.writeFileSync(path.join(root, 'note.md'), 'mine');
    await until(() => status(config).conflicts.count === 1, 'a hub conflict');
    await stopApi();
    await until(() => status(config).connection.state === 'unreachable', 'offline');
    fs.writeFileSync(path.join(root, 'note.md'), 'mine-2');
    await until(() => status(config).pending.workingFileDiffersFromBaseline === true, 'the working file compared');
    const outboxBytes = read(path.join(root, 'outbox.json'));
    const hubBefore = counts();
    const stopped = await stop(runner);
    assert.equal(stopped.code, 130);
    assert(stopped.ms < 2000, `stop took ${stopped.ms} ms`);
    assert.equal(read(path.join(root, 'outbox.json')), outboxBytes);
    assert.equal(read(path.join(root, 'note.md')), 'mine-2');
    const conflict = entries(root).find(entry => entry.outcome?.kind === 'conflict');
    assert.equal(conflict.request.body, 'mine');
    assert.equal(conflict.request.expected, 2);
    assert.equal(counts(), hubBefore);
    assert.equal(hubBefore, '3|4|1'); // revisions seed, base, hub!; receipts also for the conflict
    assert.equal(read(path.join(hubDir, 'objects', hash('mine'))), 'mine');
    const after = status(config);
    assert.equal(after.lifecycle.state, 'stopped');
    assert.equal(after.conflicts.count, 1);
    assert.equal(after.pending.workingFileDiffersFromBaseline, true);
    pass(
      `offline SIGTERM with a real hub conflict and a newer save held in the working file (capture waits on conflict review): exit 130 in ${stopped.ms} ms, both preserved`,
    );
    dropSchema();
  }
}

try {
  await portable();
  if (hubCases) await hub();
  // Secret bytes never reach output, status or any file other than the secret file itself.
  const outputs = transcript.join('\n');
  for (const token of tokens) {
    assert(!outputs.includes(token), 'a secret reached CLI output');
    for (const file of Object.keys(tree(scratch))) {
      if (!file.endsWith('.token')) assert(!fs.readFileSync(file).includes(token), `a secret reached ${file}`);
    }
  }
  pass(`${tokens.length} throwaway secret values absent from all CLI output and every scratch file except their own`);
  console.log('SYNC_CASES_PASSED');
} finally {
  for (const child of children) {
    if (child.output) console.log(`unfinished sync run output:\n${child.output()}`);
    child.kill('SIGKILL');
  }
  fs.rmSync(scratch, { recursive: true, force: true });
}
