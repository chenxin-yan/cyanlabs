// THROWAWAY: one text file, one incoming installation, serialized workers and scratch Postgres.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { container, containerCli, sql, json, hash, request, submit } from './hub-commit.mjs';
import { install, sweep } from './retirement.mjs';

const script = fileURLToPath(import.meta.url);
const hubScript = fileURLToPath(new URL('./hub-commit.mjs', import.meta.url));
const installer = fileURLToPath(new URL('./retained-install.ts', import.meta.url));
const at = (root, name) => path.join(root, name);
const read = (file) => fs.readFileSync(file, 'utf8');
const load = (root, name) => JSON.parse(read(at(root, name)));
const head = () => json('SELECT row_to_json(h) FROM head h;');
const identity = (file) => { const s = fs.statSync(file, { bigint: true }); return `${s.dev}:${s.ino}`; };
function flush(file) {
  const fd = fs.openSync(file, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function checkpoint(point, fault) {
  if (point === fault) process.kill(process.pid, 'SIGKILL');
}
function save(root, name, value, fault) {
  const temporary = at(root, `${name}.next`);
  fs.writeFileSync(temporary, JSON.stringify(value));
  flush(temporary);
  checkpoint('capture-written', fault);
  fs.renameSync(temporary, at(root, name));
  flush(root);
}
function baseline(root) {
  if (!fs.existsSync(at(root, 'baseline.json'))) return null;
  const state = load(root, 'baseline.json');
  assert.equal(state.root, identity(root), 'baseline root mismatch');
  return state;
}
function outbox(root) {
  const state = load(root, 'outbox.json');
  assert.equal(state.root, identity(root), 'outbox root mismatch');
  return state;
}
function capture(root, fault) {
  const box = outbox(root);
  if (box.entries.some((e) => !e.settled)) return 'pending-outcome';
  if (fs.existsSync(at(root, 'pull.json')) && !load(root, 'pull.json').completed) return 'pinned-install-recovery';
  if (box.entries.some((e) => e.origin === 'live' && e.outcome.kind === 'conflict')) return 'conflict-review';
  const base = baseline(root);
  if (!base) return 'baseline-review';
  const file = at(root, 'note.md');
  const fd = fs.openSync(file, 'r');
  let body;
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    body = fs.readFileSync(fd, 'utf8');
    const after = fs.fstatSync(fd, { bigint: true });
    if (identity(file) !== `${before.dev}:${before.ino}` || before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) return 'retry-changing';
  } finally { fs.closeSync(fd); }
  if (hash(body) === base.hash) return 'unchanged';
  // Small UTF-8 fixtures: the atomic outbox file contains both frozen bytes and operation metadata.
  box.entries.push({ origin: 'live', request: request(`local-${box.entries.length}`, base.revision, body), outcome: null, settled: false });
  save(root, 'outbox.json', box, fault);
  checkpoint('capture-recorded', fault);
  return 'captured';
}
function recover(root, hub, fault) {
  const box = outbox(root);
  const entry = box.entries.find((e) => !e.settled) ?? box.entries.at(-1);
  if (!entry) return 'no-pending';
  if (!entry.outcome) {
    if (fault === 'hub-commit') {
      const killed = spawnSync(process.execPath, [hubScript, '--child', hub, JSON.stringify(entry.request), 'commit']);
      assert.equal(killed.signal, 'SIGKILL');
      checkpoint('hub-commit', fault);
    }
    entry.outcome = submit(hub, entry.request);
    checkpoint('response', fault);
    save(root, 'outbox.json', box);
    checkpoint('outcome-recorded', fault);
  }
  const base = baseline(root);
  // Receipt recovery never reconstructs a lost baseline or rebases an old retained-original capture.
  if (!entry.settled && base && entry.origin === 'live' && entry.outcome.kind === 'accepted' && base.revision === entry.request.expected) {
    save(root, 'baseline.json', { ...base, revision: entry.outcome.revision, hash: hash(entry.request.body) });
  }
  checkpoint('baseline-recorded', fault);
  entry.settled = true;
  save(root, 'outbox.json', box);
  return entry.outcome.kind;
}
function pull(root, hub, fault) {
  let plan;
  if (fs.existsSync(at(root, 'pull.json'))) {
    plan = load(root, 'pull.json');
    if (plan.completed) return 'installed';
    if (!baseline(root)) return 'baseline-review';
  } else {
    const base = baseline(root);
    if (!base) return 'baseline-review';
    if (outbox(root).entries.some((e) => !e.settled || (e.origin === 'live' && e.outcome.kind === 'conflict'))) return 'pending-outcome';
    if (hash(read(at(root, 'note.md'))) !== base.hash) return 'pending-local';
    const remote = head();
    // Reuse the existing installer's fixed base→hub! fixture, not a general download/deletion API.
    assert.equal(base.hash, hash('base'));
    assert.equal(remote.hash, hash('hub!'));
    assert(remote.revision > base.revision);
    const bytes = fs.readFileSync(at(hub, `objects/${remote.hash}`));
    assert.equal(hash(bytes), remote.hash);
    fs.writeFileSync(at(root, 'incoming'), bytes);
    flush(at(root, 'incoming'));
    plan = { previous: base, remote, completed: false };
    save(root, 'pull.json', plan);
  }
  checkpoint('pull-planned', fault);
  if (fault?.startsWith('installer-')) {
    const killed = spawnSync(process.execPath, [installer, '--child', root, fault.slice('installer-'.length)]);
    assert.equal(killed.signal, 'SIGKILL');
    checkpoint(fault, fault);
  }
  const outcome = install(root, 0, 10);
  if (outcome !== 'installed') return outcome;
  checkpoint('installed', fault);
  save(root, 'baseline.json', { root: identity(root), revision: plan.remote.revision, hash: plan.remote.hash });
  checkpoint('pull-baseline', fault);
  plan.completed = true;
  save(root, 'pull.json', plan);
  checkpoint('pull-recorded', fault);
  return 'installed';
}
function retire(root, now, fault) {
  const plan = fs.existsSync(at(root, 'pull.json')) ? load(root, 'pull.json') : null;
  // Fence the separate collector until installation AND its comparison baseline are recorded.
  if (!plan?.completed || !baseline(root)) return 'pinned-install-recovery';
  const result = sweep(root, now, fault);
  checkpoint('capture-handoff', fault);
  const box = outbox(root);
  for (const captured of load(root, 'retirement.json').captures.filter((c) => c.kind !== 'baseline')) {
    assert.equal(captured.baseHash, plan.previous.hash);
    const body = read(at(root, `captures/${captured.hash}`));
    assert.equal(hash(body), captured.hash);
    // A displaced editor still writes from the OLD revision, not the just-installed remote head.
    const frozen = request(`held-${captured.id}`, plan.previous.revision, body);
    const existing = box.entries.find((e) => e.request.id === frozen.id);
    if (existing) assert.deepEqual(existing.request, frozen);
    else box.entries.push({ origin: 'held', request: frozen, outcome: null, settled: false });
  }
  save(root, 'outbox.json', box);
  checkpoint('outbox-handoff', fault);
  return result;
}

export { capture, recover, save, identity, baseline, outbox };

const main = process.argv[1] && path.resolve(process.argv[1]) === script;
if (main && process.argv[2] === '--worker') {
  const [action, root, hub, fault, now] = process.argv.slice(3);
  assert(path.basename(path.dirname(root)).startsWith('os-sync-PROTOTYPE-lifecycle-'));
  assert(['capture', 'recover', 'pull', 'retire'].includes(action));
  console.log(action === 'capture' ? capture(root, fault) : action === 'recover' ? recover(root, hub, fault)
    : action === 'pull' ? pull(root, hub, fault) : retire(root, Number(now), fault));
} else if (main) {
  assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway');
  const root = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-lifecycle-'));
  const replica = at(root, 'replica');
  const hub = at(root, 'hub');
  let ownsSchema = false;
  const pass = (message) => console.log(`PASS ${message}`);
  const worker = (action, fault = '', now = 0) => spawnSync(process.execPath,
    [script, '--worker', action, replica, hub, fault, String(now)], { encoding: 'utf8' });
  const run = (action, now = 0) => { const r = worker(action, '', now); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const crash = (action, fault, now = 0) => { const r = worker(action, fault, now); assert.equal(r.signal, 'SIGKILL', r.stderr); };
  const live = () => read(at(replica, 'note.md'));
  const entries = () => outbox(replica).entries;
  const count = () => sql('SELECT (SELECT count(*) FROM revisions), (SELECT count(*) FROM receipts), (SELECT count(*) FROM conflicts);');
  function reset() {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    sql(read(new URL('./hub-commit.sql', import.meta.url)));
    ownsSchema = true;
    for (const dir of [replica, hub]) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir); }
    fs.mkdirSync(at(hub, 'atlas')); fs.mkdirSync(at(hub, 'objects'));
    submit(hub, request('seed', 0, 'seed'));
    fs.writeFileSync(at(replica, 'note.md'), 'base');
    save(replica, 'baseline.json', { root: identity(replica), revision: 1, hash: hash('seed') });
    save(replica, 'outbox.json', { root: identity(replica), entries: [] });
  }
  function ready() {
    reset();
    assert.equal(run('capture'), 'captured');
    assert.equal(run('recover'), 'accepted');
    submit(hub, request('remote', 2, 'hub!'));
  }
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(),
      postgres: sql('SELECT version();'), containerCli, clock: '10 injected units, not elapsed seven days' }));
    reset();
    crash('capture', 'capture-written');
    assert.deepEqual(entries(), []);
    fs.writeFileSync(at(replica, 'note.md'), 'newer');
    assert.equal(run('capture'), 'captured');
    assert.equal(entries()[0].request.body, 'newer');
    pass('interrupted unpublished capture has no acknowledged record; restart captures current bytes');

    for (const fault of ['capture-recorded', 'hub-commit', 'response', 'outcome-recorded', 'baseline-recorded']) {
      reset();
      if (fault === 'capture-recorded') crash('capture', fault);
      else { assert.equal(run('capture'), 'captured'); crash('recover', fault); }
      fs.writeFileSync(at(replica, 'note.md'), 'newer');
      assert.equal(entries()[0].request.body, 'base');
      assert.equal(entries()[0].request.expected, 1);
      assert.equal(run('capture'), 'pending-outcome', 'finish local outcome application before admitting another proposal');
      assert.equal(run('recover'), 'accepted');
      assert.equal(live(), 'newer');
      assert.equal(baseline(replica).revision, 2);
      assert.equal(count(), '2|2|0');
      assert.equal(run('capture'), 'captured');
      assert.equal(entries()[1].request.body, 'newer');
      assert.equal(entries()[1].request.expected, 2);
      assert.equal(run('recover'), 'accepted');
      assert.equal(head().hash, hash('newer'));
      pass(`${fault}: restart finishes the frozen proposal once, then captures the newer save separately`);
    }
    reset();
    assert.equal(run('capture'), 'captured');
    crash('recover', 'response');
    submit(hub, request('remote', 2, 'hub!'));
    fs.unlinkSync(at(hub, `objects/${hash('seed')}`));
    fs.unlinkSync(at(hub, `objects/${hash('base')}`));
    fs.writeFileSync(at(replica, 'note.md'), 'newer');
    const before = count();
    assert.equal(run('recover'), 'accepted');
    assert.equal(count(), before);
    assert.equal(head().hash, hash('hub!'));
    assert.equal(live(), 'newer');
    assert.equal(run('pull'), 'pending-local');
    assert.equal(run('capture'), 'captured');
    assert.equal(run('recover'), 'conflict');
    assert.equal(run('pull'), 'pending-outcome');
    assert.equal(entries()[1].request.expected, 2);
    pass('lost reply after later hub revision and historical-byte expiry does not resurrect or overwrite newer work');

    reset();
    assert.equal(run('capture'), 'captured');
    crash('recover', 'response');
    fs.unlinkSync(at(replica, 'baseline.json'));
    fs.writeFileSync(at(replica, 'note.md'), 'newer');
    assert.equal(run('recover'), 'accepted');
    assert(!fs.existsSync(at(replica, 'baseline.json')));
    assert.equal(run('capture'), 'baseline-review');
    assert.equal(run('pull'), 'baseline-review');
    assert.equal(live(), 'newer');
    pass('outcome recovery survives baseline loss without reconstructing provenance or uploading newer bytes');

    for (const fault of ['pull-planned', 'installer-displaced', 'installer-published', 'installed', 'pull-baseline', 'pull-recorded']) {
      ready();
      crash('pull', fault);
      if (fault !== 'pull-recorded') {
        assert.equal(run('retire', 100), 'pinned-install-recovery');
        assert.equal(run('capture'), 'pinned-install-recovery');
      }
      if (fs.existsSync(at(replica, 'held'))) fs.writeFileSync(at(replica, 'held'), 'edit');
      assert.equal(run('pull'), 'installed');
      assert.equal(baseline(replica).revision, 3);
      assert.equal(live(), 'hub!');
      assert.equal(run('capture'), 'unchanged');
      assert(['captured', 'waiting'].includes(run('retire', 1)));
      assert.equal(run('retire', 11), 'retired');
      assert(!fs.existsSync(at(replica, 'held')));
      if (fault !== 'pull-planned') {
        const frozen = entries().at(-1);
        assert.equal(frozen.request.expected, 2, 'late original must keep its pre-install revision');
        assert.equal(frozen.request.body, 'edit');
        assert.equal(run('recover'), 'conflict');
        assert.equal(head().hash, hash('hub!'));
      }
      fs.writeFileSync(at(replica, 'note.md'), 'newer');
      fs.unlinkSync(at(replica, `captures/${hash('base')}`));
      assert.equal(run('pull'), 'installed');
      assert.equal(live(), 'newer');
      assert.equal(run('capture'), 'captured');
      assert.equal(entries().at(-1).request.expected, 3);
      pass(`${fault}: recovery fences retirement, records the delivered revision and never replays installation over a later save`);
    }
    ready();
    crash('pull', 'installer-displaced');
    fs.writeFileSync(at(replica, 'note.md'), 'newer');
    assert.equal(run('pull'), 'occupied');
    assert.equal(run('retire', 100), 'pinned-install-recovery');
    assert.equal(live(), 'newer');
    assert.equal(read(at(replica, 'held')), 'base');
    pass('occupied destination leaves installation incomplete and its original pinned');

    for (const fault of ['capture-recorded', 'capture-handoff', 'outbox-handoff', 'unlinked']) {
      ready();
      assert.equal(run('pull'), 'installed');
      fs.writeFileSync(at(replica, 'held'), 'edit');
      if (fault === 'unlinked') { assert.equal(run('retire', 1), 'captured'); crash('retire', fault, 11); }
      else crash('retire', fault, 1);
      assert(['waiting', 'retired'].includes(run('retire', fault === 'unlinked' ? 11 : 1)));
      const first = entries().find((e) => e.origin === 'held');
      assert.equal(first.request.expected, 2, 'late original must keep its pre-install revision');
      assert.equal(first.request.body, 'edit');
      assert.equal(entries().filter((e) => e.origin === 'held').length, 1);
      assert.equal(run('recover'), 'conflict');
      if (fault !== 'unlinked') {
        fs.writeFileSync(at(replica, 'held'), 'late');
        assert.equal(run('retire', 5), 'captured');
        assert.equal(run('retire', 15), 'retired');
        assert.equal(run('recover'), 'conflict');
        assert.deepEqual(entries().filter((e) => e.origin === 'held').map((e) => e.request.body), ['edit', 'late']);
      }
      assert.equal(head().hash, hash('hub!'));
      const previous = count();
      assert.equal(run('recover'), 'conflict');
      assert.equal(count(), previous);
      assert(!fs.existsSync(at(replica, 'held')));
      assert.equal(read(at(hub, `objects/${hash('edit')}`)), 'edit');
      assert.equal(read(at(replica, `captures/${hash('edit')}`)), 'edit');
      pass(`${fault}: snapshot/outbox handoff replays once with original causality; real hub conflicts survive unlink`);
    }
    console.log('PASS bounded one-file lifecycle only; no real editors, full-tree protocol, network transport, production GC or power-loss proof');
  } finally {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    fs.rmSync(root, { recursive: true, force: true });
  }
}
