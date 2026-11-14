// Issue #35 probe: the macOS Sync lifecycle inside a throwaway Tart VM, with the real gui-domain launchd
// and Home Manager generations of homeManagerModules.default (nix/darwin-vm.nix) activated for `admin`.
// Runs in the VM over ssh as admin; the Mac host only drives the VM. Every observation the evidence
// relies on is printed as one `OS-SYNC-MAC <name> <json>` line; any failed assertion exits non-zero.
// Usage: node darwin-vm.mjs <values.json> <phase>
//   main      fixtures, absent agent, activation, up/down, generations, throttling, writers, stop/kill,
//             release mismatch/update/rollback, newer state, disablement, screen lock, log retention
//   logout    `sudo launchctl bootout gui/<uid>`, then `launchctl reboot logout` (the image auto-logs in)
//   boot      after a reboot with auto-login: running offline, then the API appears
//   prelogin  after a reboot without auto-login: nothing runs, `up` refuses
//   scan      the throwaway secret absent from logs, settings, state, Atlas, plists and generations
//   identity  after a reboot: the stored root identity against the root's current device and inode
//   reenroll  test-only re-enrollment of a fresh root and state, then `up`
//   stopProbe after main: SIGTERM and `down` while a reachability probe hangs in connect (hub on an
//             unroutable address); both must end well inside the 10 s ExitTimeOut, nothing changed
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const values = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const phase = process.argv[3];
const home = process.env.HOME;
const uid = process.getuid();
const domain = `gui/${uid}`;
const label = 'dev.os.sync';
const retentionLabel = 'dev.os.sync.log-retention';
const config = `${home}/.config/os/sync.json`;
const logDir = `${home}/Library/Logs/os`;
const logFile = `${logDir}/sync.log`;
const tokenFile = `${home}/.config/os-secrets/hub-token`;
const proto = `${values.os}/lib/os/sync-prototype`;
const env = {
  ...process.env,
  PATH: `${home}/.nix-profile/bin:/nix/var/nix/profiles/default/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
};
// Atlas and replica state, minus the runner's own status file (and its .next temporary) and the lock database.
const TREE = `cd ~ && find atlas .local/state/os/sync -type f ! -name 'status.json*' ! -name 'lock.sqlite*' -print0 | sort -z | xargs -0 shasum -a 256`;
// Plumbing, not product: from ssh, `launchctl setenv` reaches the ssh session's domain, not the gui
// domain the agent runs in; this sets it in the gui domain, as a Terminal in that session would.
const asGui = `sudo launchctl asuser ${uid} sudo -u ${process.env.USER} launchctl`;

function sh(cmd, { check = true, timeout = 180_000 } = {}) {
  const r = spawnSync('/bin/bash', ['-c', cmd], { env, encoding: 'utf8', timeout });
  if (check && r.status !== 0) throw new Error(`${cmd} -> ${r.status}: ${r.stdout}${r.stderr}`);
  return { code: r.status, stdout: (r.stdout ?? '').trim(), output: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}
const out = cmd => sh(cmd).stdout;
const report = (name, value) => console.log(`OS-SYNC-MAC ${name} ${JSON.stringify(value)}`);
const now = () => performance.now() / 1000;
const round = x => Math.round(x * 100) / 100;
let step = '';
const subtest = name => console.log(`OS-SYNC-MAC-SUBTEST ${(step = name)}`);

async function wait(check, what, seconds = 60) {
  const deadline = now() + seconds;
  for (;;) {
    const value = check();
    if (value) return value;
    if (now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(250);
  }
}

function agent(name = label) {
  const r = sh(`launchctl print ${domain}/${name}`, { check: false });
  if (r.code !== 0) return null;
  const field = key => r.stdout.match(new RegExp(`^\\t${key} = (.*)$`, 'm'))?.[1] ?? null;
  return {
    state: field('state'),
    pid: field('pid') ? Number(field('pid')) : null,
    runs: Number(field('runs')),
    lastExit: field('last exit code'),
    lastSignal: field('last terminating signal'),
  };
}
const pidOf = () => agent()?.pid ?? null;
// The bracket keeps pgrep from matching this shell's own command line.
const syncPids = () =>
  sh(`pgrep -u ${uid} -f '[s]ync run --config'`, { check: false }).stdout.split('\n').filter(Boolean).map(Number);
const alive = pid => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const status = () => JSON.parse(out(`os sync status --config ${config}`));
// Fresh and written by the process launchd currently runs (not a predecessor's last report).
const fresh = () => (s => s.lifecycle.observation === 'fresh' && s.lifecycle.pid === pidOf() && s)(status());
const outbox = () => fs.readFileSync(`${home}/atlas/outbox.json`, 'utf8');
const note = () => fs.readFileSync(`${home}/atlas/note.md`, 'utf8');
const tree = () => out(TREE);
const cmdline = pid => out(`ps -o command= -p ${pid}`);
const plist = name => `${home}/Library/LaunchAgents/${name}.plist`;
const gui = () => {
  const r = sh(`launchctl print ${domain}`, { check: false });
  return r.code === 0 ? (r.stdout.match(/^\thandle = (\d+)$/m)?.[1] ?? 'present') : null;
};

// sync.log as written since a mark; the retention agent may truncate it in between.
const logSize = () => fs.statSync(logFile, { throwIfNoEntry: false })?.size ?? 0;
function logSince(mark) {
  const text = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
  return (logSize() >= mark ? text.slice(mark) : text).split('\n').filter(Boolean);
}

function activate(gen) {
  const r = sh(`VERBOSE=1 ${values.generations[gen]}/activate 2>&1`, { check: false });
  const lines = r.output.split('\n').filter(l => /agent|LaunchAgent/i.test(l));
  report(`activate-${gen}`, { exit: r.code, lines });
  return { exit: r.code, lines };
}

let api = null;
async function setApi(release) {
  if (api) {
    process.kill(-api.pid, 'SIGTERM');
    await wait(() => api.exitCode !== null || api.signalCode !== null, 'API exit', 20);
    api = null;
  }
  if (release === null) return;
  api = spawn(values.api, [], {
    env: { ...env, PORT: '8787', PROBE_RELEASE: release },
    detached: true,
    stdio: 'ignore',
  });
  await wait(() => sh('curl -sf http://127.0.0.1:8787/__probe/release', { check: false }).code === 0, 'API', 30);
}

// Records every launchd spawn of the agent (its `runs` counter) for `seconds`, with the time it was first seen.
async function watchSpawns(seconds) {
  const spawns = [];
  const end = now() + seconds;
  let runs = agent()?.runs;
  while (now() < end) {
    const a = agent();
    if (a && a.runs !== runs) spawns.push({ runs: (runs = a.runs), pid: a.pid, at: round(now()) });
    await sleep(200);
  }
  return spawns;
}
// Polls the agent and the old process for `seconds`, keeping each change of state.
async function timelineOf(old, seconds) {
  const start = now();
  const timeline = [];
  let oldGoneAt = null;
  while (now() - start < seconds) {
    const a = agent();
    if (oldGoneAt === null && !alive(old)) oldGoneAt = round(now() - start);
    const entry = {
      pid: a?.pid ?? null,
      state: a?.state ?? 'not-loaded',
      runs: a?.runs ?? null,
      lastExit: a?.lastExit ?? null,
    };
    if (JSON.stringify(entry) !== JSON.stringify(timeline.at(-1)?.entry))
      timeline.push({ at: round(now() - start), entry });
    await sleep(250);
  }
  if (oldGoneAt === null) {
    // Not killed by launchd within the window: recorded, then removed so the test can continue.
    sh(`kill -KILL ${old}`);
    oldGoneAt = 'killed by the test';
  }
  return { timeline, oldGoneAt };
}
const gaps = spawns => spawns.slice(1).map((s, i) => round(s.at - spawns[i].at));

async function main() {
  subtest('platform and graphical session');
  report('platform', {
    sw_vers: out('sw_vers'),
    uname: out('uname -a'),
    nix: out('nix --version'),
    console: out('stat -f %Su /dev/console'),
    gui: out(`launchctl print ${domain} | sed -n 1,4p`),
    filesystem: out('diskutil info / | grep -E "Personality|Type \\(Bundle\\)"'),
    caseInsensitive: fs.existsSync(home.toUpperCase()),
    autoLogin: out('defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser'),
  });
  assert(gui() && out('stat -f %Su /dev/console') === process.env.USER);

  subtest('fixtures: throwaway secret, test-only enrollment');
  // Random bytes generated in the VM; never printed and never copied out of it.
  sh(`mkdir -p -m 700 ~/.config/os-secrets && (umask 077 && head -c 24 /dev/urandom | base64 > ${tokenFile})`);
  sh(`${values.node} ${values.helper} ${proto} enroll ${home}/atlas`);
  // Working file equal to the enrolled baseline (`seed`), so nothing is captured until the test edits it.
  fs.writeFileSync(`${home}/atlas/note.md`, 'seed');
  sh('mkdir -p -m 700 ~/.local/state/os/sync');

  subtest('absent agent: up is an actionable error and starts nothing');
  activate('off');
  const up = sh(`os sync up --config ${config}`, { check: false });
  report('up-absent', { exit: up.code, output: up.output });
  assert.equal(up.code, 1);
  assert.match(
    up.output,
    /is not installed; enable Sync in Home Manager and activate\. Not starting a fallback process\./,
  );
  assert.deepEqual(syncPids(), []);
  let s = status();
  report('status-absent', { service: s.service, lifecycle: s.lifecycle });
  assert.equal(s.service.state, 'absent');

  subtest('install/activation loads the agent in the gui domain; API absent');
  activate('on');
  s = await wait(fresh, 'first tick');
  const installed = agent();
  report('after-install', {
    agent: installed,
    cmdline: cmdline(installed.pid),
    status: s,
    plist: out(`plutil -p ${plist(label)}`),
    retentionPlist: out(`plutil -p ${plist(retentionLabel)}`),
    logModes: out(`stat -f '%Sp %N' ${logDir} ${logFile}`),
    // The bind lock under HOME that the agent's first binding took.
    bindLock: out(`stat -f '%Sp %N' ${home}/.local/state/os/sync-bind.sqlite`),
  });
  assert.equal(installed.state, 'running');
  assert.equal(s.service.state, 'loaded');
  assert.equal(s.connection.state, 'unreachable');
  assert.equal(s.pending.outbox, 0);
  assert.equal(out(`stat -f %Sp ${logDir} ${logFile}`), 'drwx------\n-rw-------');

  subtest('repeated down: unloaded, KeepAlive does not respawn');
  let mark = logSize();
  const first = pidOf();
  for (let i = 0; i < 2; i++) {
    const start = now();
    const down = sh(`os sync down --config ${config}`);
    const returned = round(now() - start);
    const loadedRightAfter = agent() !== null;
    await wait(() => !alive(first), 'the runner to exit', 30);
    report(`down-${i}`, {
      output: down.output,
      seconds: returned,
      loadedRightAfter,
      exitedAfter: round(now() - start),
    });
  }
  await sleep(15000);
  s = status();
  report('after-down', {
    agent: agent(),
    pids: syncPids(),
    plistPresent: fs.existsSync(plist(label)),
    log: logSince(mark),
    status: { lifecycle: s.lifecycle, service: s.service, pending: s.pending },
  });
  assert.equal(agent(), null);
  assert.deepEqual(syncPids(), []);
  assert(fs.existsSync(plist(label)));
  assert.equal(s.lifecycle.state, 'stopped');
  assert.equal(s.service.state, 'not-loaded');
  assert(logSince(mark).includes('sync: stopped; local work preserved'));

  subtest('repeated up: one process');
  const pids = [];
  for (let i = 0; i < 2; i++) {
    const r = sh(`os sync up --config ${config}`);
    await wait(pidOf, 'agent pid');
    pids.push(pidOf());
    report(`up-${i}`, { output: r.output, pid: pids.at(-1) });
  }
  await wait(fresh, 'running after up');
  assert(pids[0] === pids[1] && pids[0] !== first);
  assert.deepEqual(syncPids(), [pids[0]]);

  subtest('same-generation activation');
  let before = pidOf();
  activate('on');
  report('same-generation-running', { before, after: pidOf() });
  assert.equal(pidOf(), before);
  sh(`os sync down --config ${config}`);
  await wait(() => !alive(before), 'stopped');
  const lines = activate('on');
  await wait(pidOf, 'agent after same-generation activation', 10).catch(() => null);
  report('same-generation-after-down', { agent: agent(), lines });
  if (!agent()) sh(`os sync up --config ${config}`);
  await wait(fresh, 'running');

  subtest('crash-restart throttling (prototype fault capture-written)');
  sh(`${asGui} setenv OS_SYNC_PROBE_FAULT capture-written`);
  sh(`launchctl kickstart -k ${domain}/${label}`);
  await wait(
    () =>
      (p =>
        p && sh(`ps eww -o command= -p ${p}`, { check: false }).stdout.includes('OS_SYNC_PROBE_FAULT=capture-written'))(
        pidOf(),
      ),
    'the fault in the agent environment',
    20,
  );
  mark = logSize();
  fs.writeFileSync(`${home}/atlas/note.md`, 'crash-loop');
  const loop = await watchSpawns(45);
  const loopAgent = agent();
  s = status();
  report('crash-loop', {
    spawns: loop,
    gaps: gaps(loop),
    agent: loopAgent,
    outboxEntries: JSON.parse(outbox()).entries.length,
    status: { lifecycle: s.lifecycle, service: s.service },
    log: logSince(mark),
  });
  assert(loop.length >= 4, 'restarted repeatedly');
  assert(Math.min(...gaps(loop)) >= 9, 'throttled');
  assert.equal(loopAgent.lastSignal, 'Killed: 9');
  assert.equal(JSON.parse(outbox()).entries.length, 0);
  assert.notEqual(s.lifecycle.state, 'running');
  sh(`${asGui} unsetenv OS_SYNC_PROBE_FAULT`);
  s = await wait(
    () => (s => s.lifecycle.observation === 'fresh' && s.pending.outbox === 1 && s)(status()),
    'the edit captured once after the fault is cleared',
    30,
  );
  report('after-crash-loop', {
    agent: agent(),
    entries: JSON.parse(outbox()).entries.map(e => e.request.id),
    pending: s.pending,
  });
  assert.equal(JSON.parse(outbox()).entries.length, 1);

  subtest('API appears later: connected without a restart; outage without exit');
  let pid = pidOf();
  let runs = agent().runs;
  await setApi('0.0.0');
  s = await wait(() => (s => s.connection.state === 'connected' && s)(status()), 'connected');
  report('api-later', { status: { connection: s.connection, release: s.release, pending: s.pending }, agent: agent() });
  assert.equal(s.release.last.compatible, true);
  mark = logSize();
  await setApi(null);
  await wait(() => status().connection.state === 'unreachable', 'unreachable again');
  await sleep(12000);
  report('api-gone', { agent: agent(), log: logSince(mark) });
  assert.equal(pidOf(), pid);
  assert.equal(agent().runs, runs);
  assert.equal(logSince(mark).filter(l => l.includes('hub unreachable')).length, 1);

  subtest('service vs foreground duplicate writer, same path and different letter case');
  pid = pidOf();
  let before_ = tree();
  // The spawn timeout turns a wrongly admitted run into a failure (macOS has no `timeout`).
  const same = sh(`os sync run --config ${config}`, { check: false, timeout: 20_000 });
  const settings = JSON.parse(fs.readFileSync(config, 'utf8'));
  const upper = { ...settings, root: `${home}/ATLAS`, state: `${home}/.local/state/os/SYNC` };
  fs.writeFileSync('/tmp/os-sync-upper-case.json', JSON.stringify(upper));
  const caseRun = sh('os sync run --config /tmp/os-sync-upper-case.json', { check: false, timeout: 20_000 });
  report('foreground-duplicate', {
    same: { exit: same.code, output: same.output },
    upperCase: { root: upper.root, state: upper.state, exit: caseRun.code, output: caseRun.output },
  });
  // 78: SYNC_REFUSAL_EXIT, the CLI's exit status for a refusal.
  assert.equal(same.code, 78);
  assert.match(same.output, /held by another sync run/);
  assert.equal(caseRun.code, 78);
  assert.match(caseRun.output, /held by another sync run/);
  assert.equal(pidOf(), pid);
  assert.equal(tree(), before_);

  subtest('changed configuration: new process on the new settings, old one stopped first');
  mark = logSize();
  let old = pidOf();
  activate('config');
  await wait(fresh, 'running on the new settings');
  let fresh_ = pidOf();
  const settingsPath = fs.realpathSync(config);
  report('changed-config', { old, new: fresh_, cmdline: cmdline(fresh_), settings: settingsPath, log: logSince(mark) });
  assert(fresh_ !== old && cmdline(fresh_).includes(settingsPath));
  assert.match(fs.readFileSync(settingsPath, 'utf8'), /localhost:8787/);
  let log = logSince(mark);
  assert(log.includes('sync: stopped; local work preserved'));
  assert(log.indexOf('sync: stopped; local work preserved') < log.findIndex(l => l.startsWith('sync: running')));
  assert(!log.some(l => l.includes('held by another')));

  subtest('down waits for termination; up refuses while a teardown is in progress (SIGSTOP fixture)');
  // SIGSTOP stands in for a stop slower than usual (Linux: a blocked hub submission); launchd's own
  // bootout sends SIGTERM and kills the process at ExitTimeOut.
  mark = logSize();
  before_ = tree();
  old = pidOf();
  sh(`kill -STOP ${old}`);
  let start = now();
  const slowDown = sh(`os sync down --config ${config}`, { check: false });
  const downReport = {
    exit: slowDown.code,
    output: slowDown.output,
    seconds: round(now() - start),
    listedAfter: agent(),
    oldAliveAfter: alive(old),
  };
  report('slow-down', downReport);
  await wait(() => !agent() && !alive(old), 'teardown finished', 20);
  sh(`os sync up --config ${config}`);
  await wait(fresh, 'running after up');
  old = pidOf();
  sh(`kill -STOP ${old}`);
  // A teardown started outside `os sync` (as Home Manager's activation does).
  sh(`launchctl bootout ${domain}/${label}`);
  const during = sh(`os sync up --config ${config}`, { check: false });
  const duringAgent = agent();
  start = now();
  await wait(() => !agent() && !alive(old), 'teardown finished', 20);
  const teardown = round(now() - start);
  const loadedAfter = agent();
  const after = sh(`os sync up --config ${config}`);
  s = await wait(fresh, 'running after the teardown');
  report('up-during-teardown', {
    up: { exit: during.code, output: during.output, agent: duringAgent },
    teardownFinishedAfter: teardown,
    loadedAfterTeardown: loadedAfter,
    upAfter: after.output,
    agent: agent(),
    log: logSince(mark),
  });
  assert.equal(downReport.exit, 0);
  assert.equal(downReport.listedAfter, null, 'down returned while the agent was still listed');
  assert(!downReport.oldAliveAfter, 'down returned before the process exited');
  assert.equal(during.code, 1, 'up during a teardown');
  assert.match(during.output, /still stopping/);
  assert.equal(tree(), before_);
  assert.equal(syncPids().length, 1);

  subtest('normal stop time of the agent: launchctl bootout to process exit, 10 runs');
  const stops = [];
  for (let i = 0; i < 10; i++) {
    await wait(fresh, 'running');
    const p = pidOf();
    const t0 = now();
    sh(`launchctl bootout ${domain}/${label}`);
    while (alive(p)) await sleep(5);
    stops.push(Math.round((now() - t0) * 1000));
    await wait(() => !agent(), 'unlisted', 15);
    sh(`launchctl bootstrap ${domain} ${plist(label)}`);
  }
  const sorted = [...stops].sort((a, b) => a - b);
  report('stop-times-ms', { runs: stops, min: sorted[0], median: sorted[5], max: sorted.at(-1) });
  await wait(fresh, 'running');

  subtest('overlapping generation restart: activation while the old process has not exited (SIGSTOP fixture)');
  mark = logSize();
  before_ = tree();
  old = pidOf();
  sh(`kill -STOP ${old}`);
  start = now();
  const overlapActivation = activate('on');
  const afterActivation = { agent: agent(), oldAlive: alive(old), seconds: round(now() - start) };
  const watched = await timelineOf(old, 40);
  report('overlap-generation', { activation: overlapActivation, afterActivation, ...watched, log: logSince(mark) });
  // Back to `config` (a changed generation again); if nothing is loaded, this activation loads it.
  activate('config');
  s = await wait(fresh, 'running after the overlapping activation', 40);
  assert.equal(tree(), before_);
  assert.equal(syncPids().length, 1);

  subtest('stop offline with pending work, then restart');
  fs.writeFileSync(`${home}/atlas/note.md`, 'offline-edit');
  await sleep(1500);
  let box = outbox();
  pid = pidOf();
  start = now();
  sh(`os sync down --config ${config}`);
  const returned = round(now() - start);
  await wait(() => !alive(pid), 'stopped', 30);
  report('stop-pending', { downReturned: returned, exited: round(now() - start), log: logSince(mark).slice(-2) });
  assert.equal(outbox(), box);
  assert.equal(note(), 'offline-edit');
  sh(`os sync up --config ${config}`);
  s = await wait(fresh, 'restart');
  report('restart-pending', { pending: s.pending });
  assert.equal(s.pending.outbox, 1);
  assert.equal(s.pending.workingFileDiffersFromBaseline, true);
  assert.equal(outbox(), box);

  subtest('forced kill: KeepAlive respawn, work preserved');
  box = outbox();
  old = pidOf();
  runs = agent().runs;
  start = now();
  sh(`launchctl kill SIGKILL ${domain}/${label}`);
  await wait(() => (p => p && p !== old)(pidOf()), 'respawn after SIGKILL', 30);
  const respawned = round(now() - start);
  s = await wait(fresh, 'running after SIGKILL');
  report('sigkill-respawn', { seconds: respawned, old, agent: agent(), runsBefore: runs });
  assert.equal(agent().lastSignal, 'Killed: 9');
  assert.equal(outbox(), box);
  assert.equal(note(), 'offline-edit');

  subtest('SIGTERM outside `down`: graceful exit 130, KeepAlive respawns it');
  old = pidOf();
  start = now();
  sh(`launchctl kill SIGTERM ${domain}/${label}`);
  await wait(() => (p => p && p !== old)(pidOf()), 'respawn after SIGTERM', 30);
  report('sigterm-respawn', { seconds: round(now() - start), agent: agent() });
  assert.equal(agent().lastExit, '130');

  subtest('mismatched release, coordinated update, old closure retained, compatible rollback');
  await setApi('0.0.1');
  s = await wait(
    () => (s => s.release.last?.compatible === false && s.lifecycle.observation === 'fresh' && s)(status()),
    'mismatch observed',
  );
  fs.writeFileSync(`${home}/atlas/note.md`, 'edited-while-mismatched');
  await sleep(1500);
  s = status();
  report('mismatch', { release: s.release, connection: s.connection, pending: s.pending, note: note() });
  assert.match(s.release.last.reason, /remote synchronization paused/);
  assert.equal(note(), 'edited-while-mismatched');
  box = outbox();
  before_ = tree();
  old = pidOf();
  activate('update');
  s = await wait(
    () => (s => s.lifecycle.observation === 'fresh' && s.release.last?.compatible === true && s)(status()),
    'compatible after the update',
  );
  report('update', { cmdline: cmdline(pidOf()), release: s.release });
  assert(cmdline(pidOf()).includes(values.osNext) && pidOf() !== old);
  const profiles = out('ls -l ~/.local/state/nix/profiles/ | grep home-manager');
  const roots = out('nix-store --gc --print-roots 2>/dev/null | grep -F home-manager || true');
  report('generations', { profiles, roots });
  assert(profiles.includes(values.generations.config));
  activate('config');
  s = await wait(
    () => (s => s.lifecycle.observation === 'fresh' && s.release.last?.compatible === false && s)(status()),
    'running after rollback',
  );
  report('rollback', { cmdline: cmdline(pidOf()), release: s.release, pending: s.pending });
  assert(cmdline(pidOf()).includes(values.os));
  assert.equal(outbox(), box);
  assert.equal(note(), 'edited-while-mismatched');
  // Nothing settled, re-enrolled or rewritten across update and rollback (identity.json included).
  assert.equal(tree(), before_);
  await setApi(null);

  subtest('incompatible newer local state is refused, nothing changed');
  pid = pidOf();
  sh(`os sync down --config ${config}`);
  await wait(() => !alive(pid), 'stopped');
  // Fixture: no newer build exists, so the test writes the newer format marker (as sync-cases.mjs does).
  const identity = `${home}/.local/state/os/sync/identity.json`;
  const v1 = fs.readFileSync(identity, 'utf8');
  fs.writeFileSync(identity, v1.replace('"stateFormat":1', '"stateFormat":2'));
  assert.match(fs.readFileSync(identity, 'utf8'), /"stateFormat":2/);
  before_ = tree();
  mark = logSize();
  sh(`os sync up --config ${config}`);
  const refusals = await watchSpawns(35);
  const refused = logSince(mark).filter(l => l.includes('newer than this build'));
  s = status();
  report('incompatible-state', {
    spawns: refusals,
    gaps: gaps(refusals),
    agent: agent(),
    message: refused[0],
    count: refused.length,
    status: { lifecycle: s.lifecycle, service: s.service },
  });
  assert(Math.min(...gaps(refusals)) >= 9, 'throttled');
  assert(refused.length >= 3);
  // launchd names sysexits codes: `last exit code = 78: EX_CONFIG`.
  assert.equal(agent().lastExit, '78: EX_CONFIG');
  assert.equal(tree(), before_);
  fs.writeFileSync(identity, v1);
  sh(`launchctl kickstart -k ${domain}/${label}`);
  await wait(fresh, 'running after the state is restored', 30);

  subtest('persistent disablement keeps Atlas and replica state');
  before_ = tree();
  pid = pidOf();
  activate('off');
  await wait(() => !alive(pid), 'stopped');
  s = status();
  report('disabled', {
    agents: [agent(), agent(retentionLabel)],
    plists: [fs.existsSync(plist(label)), fs.existsSync(plist(retentionLabel))],
    pids: syncPids(),
    status: { service: s.service, lifecycle: s.lifecycle, pending: s.pending },
  });
  assert.equal(agent(), null);
  assert.equal(agent(retentionLabel), null);
  assert(!fs.existsSync(plist(label)));
  assert.equal(s.service.state, 'absent');
  assert.equal(tree(), before_);
  activate('config');
  await wait(fresh, 'running again');

  subtest('log retention: copy, truncate in place, writer continues at offset 0');
  pid = pidOf();
  activate('retention');
  assert.equal(pidOf(), pid);
  // Grow sync.log past 2048 bytes with real runner lines (API up/down transitions).
  while (logSize() <= 2048) {
    await setApi('0.0.0');
    await wait(() => status().connection.state === 'connected', 'connected');
    await setApi(null);
    await wait(() => status().connection.state === 'unreachable', 'unreachable');
  }
  const grown = logSize();
  sh(`launchctl kickstart ${domain}/${retentionLabel}`);
  await wait(() => logSize() < grown, 'truncation', 30);
  const truncated = logSize();
  await setApi('0.0.0');
  await wait(() => status().connection.state === 'connected', 'connected');
  await setApi(null);
  await wait(() => logSize() > truncated, 'a new line', 30);
  const bytes = fs.readFileSync(logFile);
  report('retention', {
    pid: { before: pid, after: pidOf() },
    grown,
    truncated,
    sizes: out(`stat -f '%z %Sp %N' ${logDir}/*`),
    nulBytes: bytes.filter(b => b === 0).length,
    head: bytes.toString('utf8').split('\n').slice(0, 3),
  });
  assert.equal(bytes.filter(b => b === 0).length, 0);
  assert.equal(bytes.toString('utf8').indexOf('sync: '), 0);
  assert(fs.statSync(`${logFile}.1`).size > 2048);
  assert.equal(out(`stat -f %Sp ${logFile}.1`), '-rw-------');
  activate('config');
  assert.equal(pidOf(), pid);

  subtest('screen lock');
  pid = pidOf();
  sh('sudo sysadminctl -screenLock immediate -password admin');
  sh('pmset displaysleepnow');
  const jxa = `ObjC.import("CoreGraphics"); const o = ObjC.deepUnwrap(ObjC.castRefToObject($.CGSessionCopyCurrentDictionary())); JSON.stringify(o ? { locked: !!o.CGSSessionScreenIsLocked, onConsole: o.kCGSSessionOnConsoleKey } : null)`;
  const locked = await wait(
    () =>
      (r => r?.locked && r)(
        JSON.parse(out(`sudo launchctl asuser ${uid} sudo -u ${process.env.USER} osascript -l JavaScript -e '${jxa}'`)),
      ),
    'screen locked',
    30,
  );
  await sleep(20000);
  s = status();
  report('screen-lock', { session: locked, pid: { before: pid, after: pidOf() }, lifecycle: s.lifecycle });
  assert.equal(pidOf(), pid);
  assert.equal(s.lifecycle.observation, 'fresh');
}

// Local ports of SYN-SENT connections to the unroutable hub address (stop-probe phase).
const UNROUTABLE = '192.0.2.1';
const synSent = () =>
  sh(`netstat -anp tcp | awk '$6 == "SYN_SENT" && $5 ~ /^192\\.0\\.2\\.1\\./ {print $4}'`)
    .stdout.split('\n')
    .filter(Boolean);
// Returns right after a reachability probe opened a new connection to the hub.
async function newProbeSocket() {
  let seen = synSent();
  for (let i = 0; i < 1000; i++) {
    const current = synSent();
    const added = current.filter(port => !seen.includes(port));
    if (added.length) return { added, open: current };
    seen = current;
    await sleep(10);
  }
  throw new Error('no new reachability probe connection');
}

async function stopProbe() {
  subtest('stop during an in-flight reachability probe, hub on an unroutable address');
  const curl = sh(`curl -sS -o /dev/null --max-time 3 http://${UNROUTABLE}:8788/__probe/release`, { check: false });
  report('unroutable', {
    route: sh(`route -n get ${UNROUTABLE}`, { check: false }).output,
    curl: { exit: curl.code, output: curl.output },
  });
  assert.equal(curl.code, 28, 'a connection to the unroutable address times out');
  activate('unroutable');
  if (!agent()) sh(`os sync up --config ${config}`);
  let s = await wait(() => (s => s && /timeout/.test(s.connection.error ?? '') && s)(fresh()), 'a probe timeout');
  fs.writeFileSync(`${home}/atlas/note.md`, 'unroutable-edit');
  await sleep(1500);
  s = status();
  report('unroutable-running', {
    agent: agent(),
    connection: s.connection,
    pending: s.pending,
    cmdline: cmdline(pidOf()),
  });
  const box = outbox();
  const before = tree();
  const mark = logSize();
  // SIGTERM outside `down`: the process exit time and launchd's `last exit code` of the old instance.
  let pid = pidOf();
  let socket = await newProbeSocket();
  let start = now();
  sh(`launchctl kill SIGTERM ${domain}/${label}`);
  while (alive(pid)) await sleep(5);
  const sigterm = { socket, exitedAfter: round(now() - start) };
  await wait(() => (p => p && p !== pid)(pidOf()), 'respawn after SIGTERM', 30);
  sigterm.lastExit = agent().lastExit;
  report('stop-probe-sigterm', sigterm);
  // `os sync down`: bootout, returns once the process is gone (launchd kills it at ExitTimeOut 10 s).
  await wait(() => (s => s && /timeout/.test(s.connection.error ?? '') && s)(fresh()), 'probing again', 30);
  pid = pidOf();
  socket = await newProbeSocket();
  start = now();
  const down = sh(`os sync down --config ${config}`);
  const downReport = { socket, output: down.output, returnedAfter: round(now() - start), oldAlive: alive(pid) };
  const log = logSince(mark);
  report('stop-probe-down', { ...downReport, log, status: status().lifecycle });
  const unchanged = { outbox: outbox() === box, tree: tree() === before };
  report('stop-probe-unchanged', unchanged);
  activate('config');
  if (!agent()) sh(`os sync up --config ${config}`);
  await wait(fresh, 'running on the loopback hub again');
  assert.equal(sigterm.lastExit, '130');
  assert(sigterm.exitedAfter <= 3, `SIGTERM exit took ${sigterm.exitedAfter} s`);
  assert(downReport.returnedAfter <= 3, `down took ${downReport.returnedAfter} s`);
  assert(!downReport.oldAlive);
  assert.equal(log.filter(l => l === 'sync: stopped; local work preserved').length, 2);
  assert.deepEqual(unchanged, { outbox: true, tree: true });
}

async function logout() {
  for (const [name, command] of [
    ['bootout-gui', `sudo launchctl bootout ${domain}`],
    ['reboot-logout', 'launchctl reboot logout'],
  ]) {
    subtest(`logout: ${command}`);
    const session = gui();
    const pid = pidOf();
    const mark = logSize();
    const start = now();
    const r = sh(command, { check: false });
    const timeline = [];
    while (now() - start < 45) {
      const entry = { gui: gui(), pids: syncPids(), oldAlive: alive(pid) };
      if (JSON.stringify(entry) !== JSON.stringify(timeline.at(-1)?.entry))
        timeline.push({ at: round(now() - start), entry });
      await sleep(250);
    }
    const s = status();
    report(name, {
      exit: r.code,
      output: r.output,
      session,
      pid,
      timeline,
      log: logSince(mark),
      status: { lifecycle: s.lifecycle, service: s.service },
      who: out('who'),
    });
    assert(logSince(mark).includes('sync: stopped; local work preserved'), 'graceful stop at logout');
    assert(!alive(pid));
  }
}

async function boot() {
  subtest('after reboot with auto-login: running offline, API absent; later recovery');
  await wait(gui, 'gui session', 120);
  let s = await wait(fresh, 'agent after login', 120);
  const pid = pidOf();
  report('boot', {
    uptime: out('uptime'),
    gui: out(`launchctl print ${domain} | sed -n 1,4p`),
    agent: agent(),
    status: { lifecycle: s.lifecycle, connection: s.connection, pending: s.pending },
  });
  assert.equal(s.connection.state, 'unreachable');
  await setApi('0.0.0');
  s = await wait(() => (s => s.connection.state === 'connected' && s)(status()), 'recovery');
  report('boot-recovery', { agent: agent(), connection: s.connection });
  assert.equal(pidOf(), pid);
  assert.equal(agent().runs, 1);
  await setApi(null);
}

async function prelogin() {
  subtest('after reboot without auto-login: no gui session, nothing runs, up refuses');
  await sleep(30000);
  const up = sh(`os sync up --config ${config}`, { check: false });
  const s = status();
  report('prelogin', {
    uptime: out('uptime'),
    gui: gui(),
    pids: syncPids(),
    who: out('who'),
    up: { exit: up.code, output: up.output },
    service: s.service,
    lifecycle: s.lifecycle,
  });
  assert.equal(gui(), null);
  assert.deepEqual(syncPids(), []);
  assert.equal(up.code, 1);
  assert.match(up.output, /no gui\/\d+ login session; log in graphically\. Not starting a fallback process\./);
}

function scan() {
  subtest('secret and document text absent from logs, settings, state, Atlas, plists and generations');
  // Positive control first: the same grep finds the bytes in the token file.
  assert.equal(sh(`grep -lF -f ${tokenFile} ${tokenFile}`).stdout, tokenFile);
  const places = [
    logDir,
    `${home}/.config/os`,
    `${home}/.local/state/os`,
    `${home}/atlas`,
    `${home}/Library/LaunchAgents`,
  ];
  const local = sh(`grep -rlF -f ${tokenFile} ${places.join(' ')}`, { check: false });
  const closure = out(`nix-store -qR ${Object.values(values.generations).join(' ')} | sort -u`).split('\n');
  const store = sh(`grep -rlF -f ${tokenFile} ${closure.join(' ')}`, { check: false, timeout: 900_000 });
  const logs = fs
    .readdirSync(logDir)
    .map(f => fs.readFileSync(`${logDir}/${f}`, 'utf8'))
    .join('\n');
  const words = ['crash-loop', 'offline-edit', 'edited-while-mismatched'].filter(w => logs.includes(w));
  report('secret-scan', {
    places,
    localMatches: local.stdout,
    storePaths: closure.length,
    storeKiB: out(`du -sck ${closure.join(' ')} | tail -1 | cut -f1`),
    storeMatches: store.stdout,
    logFiles: out(`ls -l ${logDir}`),
    documentWordsInLogs: words,
  });
  assert.equal(local.code, 1, 'grep found the secret locally');
  assert.equal(store.code, 1, 'grep found the secret in the store');
  assert.deepEqual(words, []);
}

async function identity() {
  subtest('root identity after the reboot');
  const state = `${home}/.local/state/os/sync`;
  const bound = JSON.parse(fs.readFileSync(`${state}/identity.json`, 'utf8'));
  const current = fs.statSync(`${home}/atlas`, { bigint: true });
  const records = Object.fromEntries(
    ['outbox.json', 'baseline.json'].map(f => [f, JSON.parse(fs.readFileSync(`${home}/atlas/${f}`, 'utf8')).root]),
  );
  // The vendored prototype's own check of its records, called directly.
  const prototype = sh(`${values.node} -e "import('${proto}/lifecycle.mjs').then(m => m.outbox('${home}/atlas'))"`, {
    check: false,
  });
  const refusals = logSince(0).filter(l => l.includes('is a different, moved or replaced directory'));
  report('identity-after-reboot', {
    uptime: out('uptime'),
    bound: bound.root,
    marker: JSON.parse(fs.readFileSync(`${home}/atlas/.os-sync-root.json`, 'utf8')).state,
    prototypeRecords: records,
    now: { dev: String(current.dev), ino: String(current.ino) },
    devices: out(`stat -f '%N dev=%d ino=%i' ${home}/atlas ${state} /System/Volumes/Data /nix/store`),
    mounts: out("mount | grep -E ' on (/|/System/Volumes/Data|/nix) '"),
    prototypeOutbox: { exit: prototype.code, error: prototype.output.split('\n').find(l => /root mismatch/.test(l)) },
    agent: agent(),
    refusals: refusals.length,
    lastRefusal: refusals.at(-1),
  });
  assert.notEqual(String(current.dev), bound.root.dev);
  assert.equal(String(current.ino), bound.root.ino);
  assert.notEqual(prototype.code, 0);
  assert.match(prototype.output, /outbox root mismatch/);
  assert(refusals.length > 0);
}

async function reenroll() {
  subtest('test-only re-enrollment of a fresh root and state, then up');
  sh(`os sync down --config ${config}`);
  sh(`rm -rf ${home}/atlas ${home}/.local/state/os/sync`);
  sh(`${values.node} ${values.helper} ${proto} enroll ${home}/atlas`);
  fs.writeFileSync(`${home}/atlas/note.md`, 'seed');
  sh('mkdir -p -m 700 ~/.local/state/os/sync');
  sh(`os sync up --config ${config}`);
  const s = await wait(fresh, 'running after re-enrollment');
  report('reenrolled', {
    identity: JSON.parse(fs.readFileSync(`${home}/.local/state/os/sync/identity.json`, 'utf8')).root,
    devices: out(`stat -f '%N dev=%d ino=%i' ${home}/atlas /System/Volumes/Data /nix/store`),
    agent: agent(),
    lifecycle: s.lifecycle,
  });
}

const phases = { main, stopProbe, logout, boot, prelogin, scan, identity, reenroll };
try {
  assert(phases[phase], `unknown phase ${phase}`);
  await phases[phase]();
  console.log(`OS-SYNC-MAC-PHASE ${phase} PASS`);
} catch (error) {
  console.log(`OS-SYNC-MAC-PHASE ${phase} FAIL in "${step}": ${error.stack}`);
  process.exitCode = 1;
} finally {
  if (api) await setApi(null).catch(() => {});
}
