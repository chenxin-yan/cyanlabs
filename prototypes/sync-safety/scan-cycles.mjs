// THROWAWAY: repeated flat scans and existing-file UTF-8 pulls, serialized workers only.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { container, containerCli, sql, literal, hash, store, flush } from './hub-commit.mjs';
import { capture, submit } from './directory-safety.mjs';
import { repair } from './subtree-lifecycle.mjs';
import { freeze, recover, inventory, rootCheck, save, load, admit, receipt } from './scan-fallback.mjs';
import { install } from './retained-install.ts';
import { retain, sweep } from './retirement.mjs';

const script = fileURLToPath(import.meta.url);
const at = (root, name) => path.join(root, name);
const exists = (root, name) => fs.existsSync(at(root, name));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const identity = (file) => { const s = fs.lstatSync(file, { bigint: true }); return `${s.dev}:${s.ino}`; };
const boundary = (point, fault) => { if (point === fault) process.kill(process.pid, 'SIGKILL'); };
function archive(replica, folder, id, value) {
  const dir = at(replica, folder), name = `${id}.json`;
  if (exists(dir, name)) assert.deepEqual(load(dir, name), value, 'archive identity reused');
  else save(dir, name, value);
}
function cycle(replica, hub, fault) {
  if (exists(replica, 'pull.json')) return 'pinned-pull';
  if (!exists(replica, 'outbox.json')) {
    const result = freeze(replica, randomUUID(), undefined, fault);
    if (result.kind !== 'frozen') return result.kind;
  }
  const frozen = load(replica, 'outbox.json');
  const outcome = recover(replica, hub, fault);
  if (outcome.kind !== 'accepted') return 'conflict-review';
  // Keep the complete request/receipt before removing its active pointer. Old marker files are not authority.
  archive(replica, 'scans', frozen.request.id, { frozen, outcome });
  boundary('scan-archived', fault);
  fs.unlinkSync(at(replica, 'outbox.json')); flush(replica);
  boundary('outbox-retired', fault);
  return 'accepted';
}
function cancelPull(replica, plan, fault) {
  assert(!plan.installed && !exists(replica, `originals/${plan.id}/held`), 'cannot cancel a displaced original');
  archive(replica, 'cancelled-pulls', plan.id, plan);
  boundary('pull-cancelled', fault);
  fs.unlinkSync(at(replica, 'pull.json')); flush(replica);
  return 'pending-local';
}
function pull(replica, hub, now, fault) {
  assert(Number.isSafeInteger(now) && now >= 0);
  if (exists(replica, 'outbox.json')) return 'pending-outcome';
  let plan;
  if (exists(replica, 'pull.json')) plan = load(replica, 'pull.json');
  else {
    const before = load(replica, 'baseline.json');
    const observed = inventory(replica, before);
    assert(same(observed, inventory(replica, before)), 'scan changed');
    const local = Object.values(before.tree).filter((e) => e.kind === 'file' && !e.deleted);
    if (local.length !== Object.keys(observed).length || local.some((e) => observed[e.name]?.hash !== e.hash)) return 'pending-local';
    repair(hub);
    const snapshot = capture(), entry = 'other';
    const old = before.tree[entry], next = snapshot.tree[entry];
    assert(old && next && !old.deleted && !next.deleted && old.kind === 'file' && next.kind === 'file');
    assert.equal(old.parent, 'root'); assert.equal(next.parent, old.parent); assert.equal(next.name, old.name);
    // An accepted batch's generation does NOT certify that this unrelated entry was downloaded.
    if (same(old, next)) return 'unchanged';
    const bytes = fs.readFileSync(at(hub, `objects/${next.hash}`));
    assert.equal(hash(bytes), next.hash, 'incoming hash mismatch');
    const baseBytes = Buffer.from(observed[old.name].body, 'base64');
    assert.deepEqual(Buffer.from(bytes.toString('utf8')), bytes, 'UTF-8 pull fixture only');
    assert.deepEqual(Buffer.from(baseBytes.toString('utf8')), baseBytes, 'UTF-8 pull fixture only');
    const id = randomUUID(), slot = at(replica, `originals/${id}`);
    fs.mkdirSync(slot); flush(at(replica, 'originals'));
    fs.writeFileSync(at(slot, 'incoming'), bytes); flush(at(slot, 'incoming')); flush(slot);
    plan = { id, before, entry, next, generation: snapshot.generation,
      expected: { base: baseBytes.toString('utf8'), remote: bytes.toString('utf8') }, installed: false };
    save(replica, 'pull.json', plan);
  }
  boundary('pull-planned', fault);
  rootCheck(replica, plan.before);
  const after = { ...plan.before, generation: plan.generation, tree: { ...plan.before.tree, [plan.entry]: plan.next } };
  const current = load(replica, 'baseline.json');
  assert(same(current, plan.before) || same(current, after), 'baseline changed during pull');
  const slot = at(replica, `originals/${plan.id}`), live = at(replica, `atlas/${plan.next.name}`);
  if (exists(replica, `cancelled-pulls/${plan.id}.json`)) return cancelPull(replica, plan, fault);
  if (!plan.installed) {
    inventory(replica, plan.before); // Reject new exclusions/unsupported files even during recovery.
    if (!exists(slot, 'retirement.json')) {
      const published = fs.existsSync(live) && identity(live) === identity(at(slot, 'incoming'));
      if (!published) assert.equal(hash(fs.readFileSync(at(slot, 'incoming'))), plan.next.hash, 'staged incoming hash mismatch');
      const result = install(slot, fault?.startsWith('installer-') ? fault.slice(10) : undefined, live, plan.expected);
      if (result === 'pending-local') return cancelPull(replica, plan, fault);
      if (result !== 'installed') return result;
      retain(slot, now, 10, Buffer.from(plan.expected.base), 'installed');
      boundary('original-retained', fault);
    }
    plan.installed = true;
    save(replica, 'pull.json', plan);
  }
  boundary('pull-installed', fault);
  save(replica, 'baseline.json', after);
  boundary('pull-baseline', fault);
  if (plan.completedAt === undefined) {
    const retirement = load(slot, 'retirement.json');
    if (now < retirement.changedAt) return 'blocked-clock-rollback';
    retirement.changedAt = now;
    save(slot, 'retirement.json', retirement);
    boundary('grace-timed', fault);
    plan.completedAt = now;
    save(replica, 'pull.json', plan);
  }
  boundary('pull-completed', fault);
  archive(replica, 'pulls', plan.id, plan);
  boundary('pull-archived', fault);
  // Publication evidence is now a durable receipt; leave no extra link pinning a future displaced inode.
  if (exists(slot, 'incoming')) { fs.unlinkSync(at(slot, 'incoming')); flush(slot); }
  boundary('incoming-retired', fault);
  fs.unlinkSync(at(replica, 'pull.json')); flush(replica);
  boundary('pull-retired', fault);
  return 'installed';
}
function collect(replica, hub, now, fault) {
  if (exists(replica, 'pull.json')) return 'pinned-pull';
  rootCheck(replica, load(replica, 'baseline.json'));
  for (const name of fs.readdirSync(at(replica, 'pulls')).sort()) {
    const plan = load(at(replica, 'pulls'), name), slot = at(replica, `originals/${plan.id}`);
    sweep(slot, now, fault);
    boundary('capture-handoff', fault);
    for (const candidate of load(slot, 'retirement.json').captures.filter((c) => c.kind !== 'baseline')) {
      const bytes = fs.readFileSync(at(slot, `captures/${candidate.hash}`));
      assert.equal(hash(bytes), candidate.hash);
      const request = { id: `${plan.id}:${candidate.id}`, operations: [{ op: 'edit', entry: plan.entry,
        expected: plan.before.tree[plan.entry].content, hash: candidate.hash }] };
      archive(replica, 'held-requests', request.id, request);
      boundary('held-recorded', fault);
      repair(hub);
      let outcome = receipt(request);
      if (!outcome) { store(hub, bytes); outcome = admit(request); }
      boundary('held-commit', fault);
      repair(hub);
      archive(replica, 'held-outcomes', request.id, outcome);
    }
  }
  // ponytail: immutable request/receipt archives and captures accumulate; no metadata or candidate GC here.
  return 'collected';
}

if (process.argv[2] === '--worker') {
  const [action, replica, hub, fault = '', clock = '0'] = process.argv.slice(3);
  assert(path.basename(replica).startsWith('os-sync-PROTOTYPE-cycles-'));
  assert(['cycle', 'pull', 'collect'].includes(action));
  console.log(action === 'cycle' ? cycle(replica, hub, fault) : action === 'pull' ? pull(replica, hub, Number(clock), fault)
    : collect(replica, hub, Number(clock), fault));
} else {
  assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway');
  const root = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-cycles-harness-')), hub = at(root, 'hub');
  const replicas = [];
  let ownsSchema = false, groups = 0;
  const pass = (message) => { groups++; console.log(`PASS ${message}`); };
  const call = (r, action, fault = '', now = 0) => spawnSync(process.execPath,
    [script, '--worker', action, r, hub, fault, String(now)], { encoding: 'utf8', timeout: 120000 });
  const ok = (r, action, now = 0) => { const p = call(r, action, '', now); assert.equal(p.status, 0, p.stderr); return p.stdout.trim(); };
  const crash = (r, action, fault, now = 0) => { const p = call(r, action, fault, now); assert.equal(p.signal, 'SIGKILL', p.stderr); };
  const fail = (r, action, pattern) => { const p = call(r, action); assert.notEqual(p.status, 0); assert.match(p.stderr, pattern); };
  const live = (r, name = 'other.md') => fs.readFileSync(at(r, `atlas/${name}`), 'utf8');
  const records = (r, folder) => fs.readdirSync(at(r, folder)).sort().map((n) => load(at(r, folder), n));
  const counts = () => sql('SELECT (SELECT count(*) FROM directory_revisions), (SELECT count(*) FROM receipts);');
  function reset() {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    sql(fs.readFileSync(new URL('./directory-state.sql', import.meta.url), 'utf8')); ownsSchema = true;
    fs.rmSync(hub, { recursive: true, force: true }); fs.mkdirSync(at(hub, 'objects'), { recursive: true }); flush(root); flush(hub);
    const node = (name, body) => ({ parent: 'root', name, kind: 'file', content: 0, place: 0, hash: store(hub, body), deleted: false });
    const tree = { root: { parent: null, name: '', kind: 'dir', content: 0, place: 0, hash: null, deleted: false },
      a: node('old.md', 'local-base'), other: node('other.md', 'base') };
    sql(`UPDATE directory_state SET generation = 10, tree = ${literal(tree)};
      INSERT INTO directory_revisions SELECT generation, tree FROM directory_state;`); repair(hub);
    const r = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-cycles-')); replicas.push(r);
    for (const name of ['atlas', 'objects', 'scans', 'pulls', 'cancelled-pulls', 'originals', 'held-requests', 'held-outcomes']) fs.mkdirSync(at(r, name));
    flush(r);
    for (const e of Object.values(tree)) if (e.kind === 'file') fs.copyFileSync(at(hub, `objects/${e.hash}`), at(r, `atlas/${e.name}`));
    const config = { threshold: 10 }; save(r, 'config.json', config);
    save(r, 'baseline.json', { root: identity(at(r, 'atlas')), policy: hash(JSON.stringify(config)), generation: 10, tree });
    return r;
  }
  function move(r) {
    fs.renameSync(at(r, 'atlas/old.md'), at(r, 'atlas/new.md'));
    fs.writeFileSync(at(r, 'atlas/new.md'), 'candidate');
  }
  function remote(body, entry = 'other') {
    assert.equal(submit({ id: randomUUID(), op: 'edit', entry, expected: capture().tree[entry].content,
      hash: store(hub, body) }).kind, 'accepted'); repair(hub);
  }
  function ready() { const r = reset(); remote('hub!'); return r; }
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(), containerCli,
      postgres: sql('SELECT version();'), fsync: sql('SHOW fsync;'), synchronous_commit: sql('SHOW synchronous_commit;') }));
    for (const fault of ['outbox', 'hub-commit', 'baseline-recorded', 'scan-archived', 'outbox-retired']) {
      const r = reset(); move(r); crash(r, 'cycle', fault);
      const first = exists(r, 'outbox.json') ? load(r, 'outbox.json') : records(r, 'scans')[0].frozen;
      fs.writeFileSync(at(r, 'atlas/new.md'), 'newer');
      assert.equal(ok(r, 'pull'), fault === 'outbox-retired' ? 'pending-local' : 'pending-outcome');
      assert.equal(ok(r, 'cycle'), 'accepted');
      if (fault !== 'outbox-retired') assert.equal(ok(r, 'cycle'), 'accepted');
      const history = records(r, 'scans'); assert.equal(history.length, 2);
      assert.notEqual(history[0].frozen.request.id, history[1].frozen.request.id);
      const newest = history.find((h) => h.frozen.request.id !== first.request.id);
      assert.equal(newest.frozen.request.operations.length, 1);
      assert.equal(newest.frozen.request.operations[0].expected, 0);
      assert.equal(newest.frozen.request.operations[0].hash, hash('newer'));
      assert.equal(capture().generation, 12); assert.equal(counts(), '3|2');
      assert.equal(live(r, 'new.md'), 'newer'); assert.equal(ok(r, 'cycle'), 'unchanged');
      assert.equal(receipt(first.request).generation, 11);
      pass(`${fault}: recover then retire one request, capture newer bytes under a fresh identity with the original next precondition`);
    }
    {
      const r = reset(); move(r); remote('hub!'); assert.equal(ok(r, 'cycle'), 'accepted');
      assert.equal(load(r, 'baseline.json').generation, capture().generation);
      assert.equal(live(r), 'base'); assert.equal(ok(r, 'pull'), 'installed'); assert.equal(live(r), 'hub!');
      assert.equal(load(r, 'baseline.json').tree.other.hash, hash('hub!'));
      remote('next'); assert.equal(ok(r, 'pull'), 'installed'); assert.equal(live(r), 'next');
      assert.equal(records(r, 'pulls').length, 2);
      fs.writeFileSync(at(r, 'atlas/other.md'), 'later-local');
      assert.equal(ok(r, 'pull'), 'pending-local'); assert.equal(ok(r, 'cycle'), 'accepted');
      assert.equal(capture().tree.other.hash, hash('later-local'));
      assert.equal(ok(r, 'pull'), 'unchanged');
      pass('equal receipt/head generation cannot hide an undelivered entry; two pulls and a later local scan converge separately');
    }
    for (const fault of ['pull-planned', 'installer-displaced', 'installer-published', 'original-retained', 'pull-installed', 'pull-baseline', 'grace-timed', 'pull-completed', 'pull-archived', 'incoming-retired', 'pull-retired']) {
      const r = ready(); crash(r, 'pull', fault);
      if (fault !== 'pull-retired') {
        assert.equal(ok(r, 'cycle'), 'pinned-pull'); assert.equal(ok(r, 'collect', 100), 'pinned-pull');
      }
      assert.equal(ok(r, 'pull'), fault === 'pull-retired' ? 'unchanged' : 'installed');
      assert.equal(live(r), 'hub!'); assert.equal(records(r, 'pulls').length, 1);
      assert(!exists(r, `originals/${records(r, 'pulls')[0].id}/incoming`));
      fs.writeFileSync(at(r, 'atlas/other.md'), 'working-after');
      assert.equal(ok(r, 'pull'), 'pending-local'); assert.equal(ok(r, 'cycle'), 'accepted');
      assert.equal(capture().tree.other.hash, hash('working-after'));
      pass(`${fault}: resume the pinned installation, archive its receipt, then admit a later save without replaying displacement`);
    }
    {
      const r = ready(); assert.equal(ok(r, 'pull', 100), 'installed');
      const first = records(r, 'pulls')[0]; assert.equal(first.completedAt, 100);
      assert.equal(ok(r, 'collect', 100), 'collected'); assert(exists(r, `originals/${first.id}/held`));
      assert.equal(ok(r, 'collect', 109), 'collected'); assert(exists(r, `originals/${first.id}/held`));
      assert.equal(ok(r, 'collect', 110), 'collected'); assert(!exists(r, `originals/${first.id}/held`));
      remote('second'); assert.equal(ok(r, 'pull', 200), 'installed');
      const second = records(r, 'pulls').find((p) => p.id !== first.id);
      assert.equal(second.completedAt, 200); assert.equal(ok(r, 'collect', 200), 'collected');
      assert(exists(r, `originals/${second.id}/held`)); assert.equal(ok(r, 'collect', 210), 'collected');
      assert(!exists(r, `originals/${second.id}/held`));
      pass('successive installations after clock advancement each get a full grace from their own durable completion');
    }
    for (const fault of ['pull-baseline', 'grace-timed', 'pull-completed']) {
      const r = ready(); crash(r, 'pull', fault, 100);
      if (fault !== 'pull-completed') {
        assert.equal(ok(r, 'pull', 90), 'blocked-clock-rollback'); assert.equal(ok(r, 'collect', 200), 'pinned-pull');
      }
      assert.equal(ok(r, 'pull', 150), 'installed');
      const plan = records(r, 'pulls')[0], completedAt = fault === 'pull-completed' ? 100 : 150;
      assert.equal(plan.completedAt, completedAt);
      assert.equal(load(at(r, `originals/${plan.id}`), 'retirement.json').changedAt, completedAt);
      assert.equal(ok(r, 'collect', completedAt + 9), 'collected'); assert(exists(r, `originals/${plan.id}/held`));
      assert.equal(ok(r, 'collect', completedAt + 10), 'collected'); assert(!exists(r, `originals/${plan.id}/held`));
      pass(`${fault}: delayed local completion starts grace conservatively; recorded completion replays without resetting its clock`);
    }
    for (const atomic of [false, true]) {
      const r = ready(); crash(r, 'pull', 'original-retained');
      if (atomic) { fs.writeFileSync(at(r, 'atlas/temp.md'), 'replacement'); fs.renameSync(at(r, 'atlas/temp.md'), at(r, 'atlas/other.md')); }
      else fs.writeFileSync(at(r, 'atlas/other.md'), 'in-place');
      assert.equal(ok(r, 'pull'), 'installed'); assert.equal(live(r), atomic ? 'replacement' : 'in-place');
      assert.equal(ok(r, 'cycle'), 'accepted');
      assert.equal(capture().tree.other.hash, hash(atomic ? 'replacement' : 'in-place'));
      pass(`${atomic ? 'replacement' : 'in-place'} save after durable installer receipt remains a new local edit, not reinstallable remote bytes`);
    }
    for (const fault of ['capture-handoff', 'held-recorded', 'held-commit', 'unlinked']) {
      const r = ready(); const fd = fs.openSync(at(r, 'atlas/other.md'), 'r+');
      try {
        assert.equal(ok(r, 'pull'), 'installed'); fs.writeSync(fd, 'late', 0, 'utf8'); fs.fsyncSync(fd);
        if (fault === 'unlinked') { assert.equal(ok(r, 'collect', 1), 'collected'); crash(r, 'collect', fault, 11); }
        else crash(r, 'collect', fault, 1);
        assert.equal(ok(r, 'collect', 11), 'collected');
        const requests = records(r, 'held-requests'); assert.equal(requests.length, 1);
        assert.equal(requests[0].operations[0].expected, 0); assert.equal(requests[0].operations[0].hash, hash('late'));
        assert.equal(records(r, 'held-outcomes')[0].kind, 'conflict');
        assert.equal(load(r, 'baseline.json').tree.other.content, 1);
        assert.equal(live(r), 'hub!'); assert.equal(capture().tree.other.hash, hash('hub!'));
        const plan = records(r, 'pulls')[0], slot = at(r, `originals/${plan.id}`);
        assert(!exists(slot, 'held')); assert.equal(fs.readFileSync(at(slot, `captures/${hash('late')}`), 'utf8'), 'late');
        const prior = counts(); assert.equal(ok(r, 'collect', 100), 'collected'); assert.equal(counts(), prior);
        pass(`${fault}: retained-original capture keeps pre-install causality and one conflict across handoff, retirement and restart`);
      } finally { fs.closeSync(fd); }
    }
    {
      const r = ready(); crash(r, 'pull', 'installer-displaced'); fs.writeFileSync(at(r, 'atlas/other.md'), 'occupied');
      assert.equal(ok(r, 'pull'), 'occupied'); assert.equal(ok(r, 'cycle'), 'pinned-pull');
      assert.equal(live(r), 'occupied'); assert.equal(ok(r, 'collect', 100), 'pinned-pull');
      pass('newly occupied target stops publication and keeps original/plan pinned');
    }
    {
      const r = ready(); crash(r, 'pull', 'pull-planned'); fs.writeFileSync(at(r, 'atlas/other.md'), 'dirty');
      assert.equal(ok(r, 'pull'), 'pending-local'); assert.equal(live(r), 'dirty');
      assert.equal(ok(r, 'cycle'), 'conflict-review');
      assert.equal(load(r, 'outbox.json').request.operations[0].hash, hash('dirty'));
      pass('detected divergence before displacement cancels the pull, then captures the newer bytes with their old precondition');
    }
    {
      const r = ready(); crash(r, 'pull', 'pull-planned'); fs.writeFileSync(at(r, 'atlas/other.md'), 'dirty');
      crash(r, 'pull', 'pull-cancelled'); assert.equal(ok(r, 'cycle'), 'pinned-pull');
      fs.writeFileSync(at(r, 'atlas/other.md'), 'base');
      assert.equal(ok(r, 'pull'), 'pending-local'); assert.equal(live(r), 'base');
      assert.equal(records(r, 'cancelled-pulls').length, 1); assert(!exists(r, 'pull.json'));
      assert.equal(ok(r, 'pull'), 'installed');
      pass('cancelled-before-displacement receipt survives restart even if working bytes return to baseline; a later pull gets fresh intent');
    }
    {
      const r = ready(); assert.equal(ok(r, 'pull'), 'installed');
      const fd = fs.openSync(at(r, 'atlas/other.md'), 'r+');
      try {
        remote('next'); assert.equal(ok(r, 'pull'), 'installed');
        fs.writeSync(fd, 'late', 0, 'utf8'); fs.fsyncSync(fd);
        assert.equal(ok(r, 'collect', 1), 'collected'); assert.equal(ok(r, 'collect', 11), 'collected');
        assert.equal(fs.fstatSync(fd).nlink, 0, 'old incoming staging alias must not defeat original retirement');
        assert.equal(live(r), 'next'); assert.equal(records(r, 'held-requests')[0].operations[0].expected, 1);
      } finally { fs.closeSync(fd); }
      pass('successive pulls release prior staging aliases; the second retained original retires with its own pre-install version');
    }
    {
      const r = reset(); move(r); crash(r, 'cycle', 'outbox'); remote('competing', 'a');
      assert.equal(ok(r, 'cycle'), 'conflict-review'); const box = load(r, 'outbox.json');
      fs.writeFileSync(at(r, 'atlas/new.md'), 'newer-conflict');
      assert.equal(ok(r, 'cycle'), 'conflict-review'); assert.deepEqual(load(r, 'outbox.json'), box);
      assert.equal(ok(r, 'pull'), 'pending-outcome'); assert.equal(records(r, 'scans').length, 0);
      assert.equal(fs.readFileSync(at(r, `objects/${hash('candidate')}`), 'utf8'), 'candidate');
      assert.equal(live(r, 'new.md'), 'newer-conflict');
      pass('conflicted whole-scan batch stays active with frozen candidates and newer working bytes; no automatic conflict resolution');
    }
    for (const phase of ['outbox', 'scan-archived', 'pull-installed']) {
      const r = phase === 'pull-installed' ? ready() : reset();
      if (phase !== 'pull-installed') move(r);
      crash(r, phase === 'pull-installed' ? 'pull' : 'cycle', phase);
      fs.unlinkSync(at(r, 'baseline.json'));
      fail(r, phase === 'pull-installed' ? 'pull' : 'cycle', /ENOENT/);
      assert(!exists(r, 'baseline.json'));
      assert(exists(r, phase === 'pull-installed' ? 'pull.json' : 'outbox.json'));
      pass(`${phase}: archived or known outcome cannot reconstruct a lost baseline or release the active recovery fence`);
    }
    for (const problem of ['root', 'exclusion', 'configuration', 'corruption']) {
      const r = ready(); crash(r, 'pull', 'pull-planned');
      if (problem === 'root') { fs.renameSync(at(r, 'atlas'), at(r, 'displaced')); fs.mkdirSync(at(r, 'atlas')); }
      if (problem === 'exclusion') fs.mkdirSync(at(r, 'atlas/.git'));
      if (problem === 'configuration') save(r, 'config.json', { threshold: 20 });
      if (problem === 'corruption') fs.writeFileSync(at(r, `originals/${load(r, 'pull.json').id}/incoming`), 'corrupt');
      fail(r, 'pull', /root identity|excluded content|configuration changed|staged incoming hash mismatch/);
      assert(exists(r, 'pull.json')); assert.equal(load(r, 'baseline.json').generation, 10);
      pass(`${problem}: incoming recovery retains its fence and original baseline instead of claiming delivery`);
    }
    console.log(`PASS ${groups} bounded scan-cycle groups; no recursive incoming create/delete/move, parallel workers, complete feed cursor or power-loss proof`);
  } finally {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    for (const r of replicas) fs.rmSync(r, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}
