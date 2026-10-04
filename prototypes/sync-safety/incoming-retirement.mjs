// THROWAWAY: database-free retirement of the current incoming journal's held originals (incoming-journal.py `retire`),
// plus a bounded storage workload (--workload). Synthetic hub snapshots/objects, injected clock, SIGKILL only.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { container, containerCli, sql, literal, hash, store, flush } from './hub-commit.mjs';
import { save, load, receipt } from './scan-fallback.mjs';
import { decide, subtree, capture as hubState, location, submit } from './directory-safety.mjs';
import { repair } from './subtree-lifecycle.mjs';
import { python, collect as handoff } from './incoming-journal.mjs';

const at = path.join, fixtures = [], failed = [];
const worker = fileURLToPath(new URL('./incoming-journal.py', import.meta.url));
const GRACE = 604800;
let groups = 0, limits = 0;
// Every group runs, so a red run names each failing case instead of only the first.
function group(label, fn) {
  try { fn(); groups++; console.log(`PASS ${label}`); } catch (error) { failed.push(label); console.log(`FAIL ${label}: ${error.stack}`); }
}
const state = (r) => at(r, 'state');
const hub = (r) => at(r, 'hub');
const baseline = (r) => load(state(r), 'baseline.json').tree;
const read = (r, rel) => fs.readFileSync(at(r, rel), 'utf8');
const exists = (r, rel) => fs.existsSync(at(r, rel));
const ino = (r, rel) => fs.lstatSync(at(r, rel)).ino;
const journals = (r) => fs.readdirSync(at(state(r), 'ops')).filter((n) => exists(r, `state/ops/${n}/journal.json`)).sort()
  .map((n) => load(at(state(r), 'ops', n), 'journal.json'));
const op = (r, label) => journals(r).find((j) => (j.path ?? j.keys.join(',')) === label && j.phase !== 'cancelled');
const held = (r, label) => at(state(r), 'ops', op(r, label).id, 'held');
const listing = (dir) => fs.readdirSync(dir, { recursive: true }).sort();
const requests = (r) => fs.readdirSync(at(state(r), 'held-requests')).filter((n) => n.endsWith('.json')).sort()
  .map((n) => load(at(state(r), 'held-requests'), n));
const captured = (r, body) => exists(r, `state/captures/${hash(body)}`);
const entry = (r, parent, name, kind, body) => ({ parent, name, kind, content: 0, place: 0,
  hash: body === undefined ? null : store(hub(r), body), deleted: false });
function fixture(prefix = 'os-sync-PROTOTYPE-incoming-retire-') {
  const r = fs.mkdtempSync(at(os.tmpdir(), prefix));
  fixtures.push(r);
  for (const d of ['hub/objects', 'atlas/Alpha/Sub', 'atlas/Alpha/Empty', 'atlas/Beta', 'atlas/Gamma', 'state/ops', 'state/objects',
    'state/captures', 'state/held-requests', 'state/held-outcomes', 'state/outbox', 'state/outcomes', 'state/sent']) fs.mkdirSync(at(r, d), { recursive: true });
  const tree = { root: entry(r, null, '', 'dir'), alpha: entry(r, 'root', 'Alpha', 'dir'), a: entry(r, 'alpha', 'a.md', 'file', 'alpha-a'),
    sub: entry(r, 'alpha', 'Sub', 'dir'), deep: entry(r, 'sub', 'deep.md', 'file', 'deep'), empty: entry(r, 'alpha', 'Empty', 'dir'),
    beta: entry(r, 'root', 'Beta', 'dir'), b: entry(r, 'beta', 'b.md', 'file', 'beta-b'), gamma: entry(r, 'root', 'Gamma', 'dir'),
    g: entry(r, 'gamma', 'g.md', 'file', 'gamma'), top: entry(r, 'root', 'top.md', 'file', 'top') };
  for (const [rel, body] of [['Alpha/a.md', 'alpha-a'], ['Alpha/Sub/deep.md', 'deep'], ['Beta/b.md', 'beta-b'], ['Gamma/g.md', 'gamma'],
    ['top.md', 'top']]) fs.writeFileSync(at(r, 'atlas', rel), body);
  const config = JSON.stringify({ threshold: 10 });
  fs.writeFileSync(at(state(r), 'config.json'), config);
  const s = fs.statSync(at(r, 'atlas'));
  save(state(r), 'baseline.json', { root: [s.dev, s.ino], policy: hash(config), tree });
  return r;
}
function edit(r, tree, changes) {
  const next = structuredClone(tree);
  for (const [id, body] of Object.entries(changes)) next[id] = { ...next[id], content: next[id].content + 1, hash: store(hub(r), body) };
  return next;
}
// Exact hub tombstones from the explicit-ID metadata helper.
const remove = (tree, id) => decide(tree, { op: 'delete', entry: id, expected: subtree(tree, id) }).tree;
// Structural whole-owner fallback: cross-root folder move Alpha/Sub -> Beta/Sub plus a new Alpha/Fresh folder.
function structural(r, tree) {
  const next = structuredClone(tree);
  next.sub = { ...next.sub, parent: 'beta', place: next.sub.place + 1 };
  next.fresh = entry(r, 'alpha', 'Fresh', 'dir');
  return next;
}
const ok = (c) => { assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
const killed = (c) => assert.equal(c.signal, 'SIGKILL', c.stderr + c.stdout);
const clock = (now) => (now === undefined ? {} : { now });
const pullChild = (r, tree, now, fault = '') => python('pull', r, { tree, objects: at(hub(r), 'objects'), ...clock(now) }, fault);
const pull = (r, tree, now, fault) => ok(pullChild(r, tree, now, fault));
const OMIT = Symbol('omit');
const retireChild = (r, now, grace = 10, fault = '') => python('retire', r, { ...clock(now), ...(grace === OMIT ? {} : { grace }) }, fault);
const retire = (r, now, grace, fault) => ok(retireChild(r, now, grace, fault));
// Injected clock always: a real-clock collect would record a time far ahead of the injected retire clock.
const collectChild = (r, now, fault = '') => python('collect', r, { now }, fault);
const collect = (r, now, fault) => ok(collectChild(r, now, fault));
// Observed fsync order: the unchanged worker under a wrapper that logs each fsync'd descriptor's (dev, ino).
function traced(action, r, input) {
  const wrapper = `import os, runpy, sys
real = os.fsync
def fsync(fd):
    s = os.fstat(fd)
    sys.stderr.write(f"FSYNC {s.st_dev}:{s.st_ino}\\n")
    real(fd)
os.fsync = fsync
sys.path.insert(0, ${JSON.stringify(path.dirname(worker))})
sys.argv = [${JSON.stringify(worker)}, ${JSON.stringify(action)}, ${JSON.stringify(r)}]
runpy.run_path(sys.argv[0], run_name="__main__")`;
  const c = spawnSync('python3', ['-B', '-c', wrapper], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);
  const order = [...c.stderr.matchAll(/FSYNC (\d+:\d+)/g)].map((m) => m[1]);
  const key = (file) => { const st = fs.statSync(file, { bigint: true }); return `${st.dev}:${st.ino}`; };
  // `first` was flushed before any flush of `then` (e.g. the op directory that commits journal.json).
  const before = (first, then) => { const a = order.indexOf(key(first)), b = order.indexOf(key(then)); return a >= 0 && b >= 0 && a < b; };
  return { result: JSON.parse(c.stdout), order, before, key };
}
const statuses = (result) => Object.values(result).sort();
const record = (r, label) => op(r, label).retirement;
function rewrite(dir, data) { // An in-place write through a fresh descriptor: same inode, new bytes.
  const fd = fs.openSync(dir, 'r+');
  try { fs.ftruncateSync(fd, 0); fs.writeSync(fd, data, 0); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function suite() {
  console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(),
    python: spawnSync('python3', ['--version'], { encoding: 'utf8' }).stdout.trim(), grace: '10 injected seconds unless stated' }));
  group('narrow edit/delete/move/create: actual originals retained until grace, then only they retire; siblings, receipts and replay untouched', () => {
    const r = fixture(), tree = baseline(r);
    const originals = { deep: ino(r, 'atlas/Alpha/Sub/deep.md'), top: ino(r, 'atlas/top.md'), b: ino(r, 'atlas/Beta/b.md') };
    const siblings = ['Alpha', 'Alpha/Sub', 'Alpha/a.md', 'Alpha/Empty', 'Beta', 'Gamma'];
    const inodes = () => siblings.map((rel) => ino(r, `atlas/${rel}`)), kept = inodes();
    const next = edit(r, tree, { deep: 'deep-2' });
    next.top = { ...tree.top, deleted: true, place: 1 };
    next.b = { ...tree.b, parent: 'gamma', name: 'moved.md', place: 1 };
    next.fresh = entry(r, 'alpha', 'new.md', 'file', 'fresh');
    assert.deepEqual(pull(r, next, 100),
      { 'Alpha/Sub/deep.md': 'completed', 'Alpha/new.md': 'completed', 'Gamma/moved.md': 'completed', 'top.md': 'completed' });
    assert(journals(r).every((j) => j.completedAt === 100));
    const heldIno = { deep: ino(held(r, 'Alpha/Sub/deep.md'), 'deep.md'), top: ino(held(r, 'top.md'), 'top.md'),
      b: ino(held(r, 'Gamma/moved.md'), 'b.md') };
    assert.deepEqual(heldIno, originals, 'the actual original inodes are held');
    assert.deepEqual(statuses(retire(r, 109)), ['waiting', 'waiting', 'waiting', 'waiting']);
    assert.deepEqual({ deep: ino(held(r, 'Alpha/Sub/deep.md'), 'deep.md'), top: ino(held(r, 'top.md'), 'top.md'),
      b: ino(held(r, 'Gamma/moved.md'), 'b.md') }, originals);
    assert(['deep', 'top', 'beta-b'].every((body) => captured(r, body)), 'unchanged originals snapshotted locally before eligibility');
    const later = edit(r, next, { g: 'gamma-2' });
    assert.deepEqual(pull(r, later, 105), { 'Gamma/g.md': 'completed' }, 'independent baseline progress');
    const results = retire(r, 110);
    assert.equal(results[op(r, 'Gamma/g.md').id], 'waiting', 'a later installation keeps its own grace');
    assert.deepEqual(statuses(results), ['retired', 'retired', 'retired', 'retired', 'waiting']);
    for (const label of ['Alpha/Sub/deep.md', 'top.md', 'Gamma/moved.md', 'Alpha/new.md']) assert.deepEqual(fs.readdirSync(held(r, label)), []);
    assert.deepEqual(inodes(), kept, 'retirement never touches Atlas siblings or ancestors');
    assert.deepEqual([read(r, 'atlas/Alpha/Sub/deep.md'), read(r, 'atlas/Gamma/moved.md'), read(r, 'atlas/Alpha/new.md')], ['deep-2', 'beta-b', 'fresh']);
    assert(!exists(r, 'atlas/top.md') && !exists(r, 'atlas/Beta/b.md'));
    assert(['deep', 'top', 'beta-b'].every((body) => captured(r, body)), 'snapshots outlive the originals');
    assert(journals(r).every((j) => j.phase === 'complete'), 'receipts kept');
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'later-local');
    assert.deepEqual(pull(r, later, 300), {});
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'later-local', 'receipt replay after retirement never reinstalls');
    assert.deepEqual(journals(r).map((j) => j.completedAt).sort(), [100, 100, 100, 100, 105]);
    assert.deepEqual(statuses(retire(r, 115)), ['retired', 'retired', 'retired', 'retired', 'retired']);
    const done = journals(r);
    assert.deepEqual(statuses(retire(r, 5000)), ['retired', 'retired', 'retired', 'retired', 'retired']);
    assert.deepEqual(journals(r), done, 'a retired journal is not rewritten by later cycles');
  });
  group('whole-owner multi-root replacement and nested/empty-directory owner deletion: held trees retire leaves then empty dirs only', () => {
    const r = fixture(), tree = baseline(r);
    const rels = ['Alpha', 'Alpha/Sub', 'Alpha/Empty', 'Alpha/a.md', 'Alpha/Sub/deep.md', 'Beta', 'Beta/b.md', 'Gamma', 'Gamma/g.md'];
    const originals = Object.fromEntries(rels.map((rel) => [rel, ino(r, `atlas/${rel}`)]));
    const next = remove(structural(r, tree), 'gamma');
    assert.deepEqual(pull(r, next, 100), { 'alpha,beta': 'completed', gamma: 'completed' });
    const heldIno = (rel) => ino(held(r, rel.startsWith('Gamma') ? 'gamma' : 'alpha,beta'), rel);
    assert.deepEqual(Object.fromEntries(rels.map((rel) => [rel, heldIno(rel)])), originals, 'actual original inodes held, including empty dirs');
    assert.deepEqual(op(r, 'alpha,beta').old_roots, ['Alpha', 'Beta']);
    assert.deepEqual(statuses(retire(r, 109)), ['waiting', 'waiting']);
    assert(['alpha-a', 'deep', 'beta-b', 'gamma'].every((body) => captured(r, body)));
    assert.deepEqual(statuses(retire(r, 110)), ['retired', 'retired']);
    assert.deepEqual([fs.readdirSync(held(r, 'alpha,beta')), fs.readdirSync(held(r, 'gamma'))], [[], []]);
    assert.deepEqual(record(r, 'alpha,beta').removed,
      ['Alpha/Sub/deep.md', 'Alpha/a.md', 'Beta/b.md', 'Alpha/Empty', 'Alpha/Sub', 'Alpha', 'Beta'], 'leaves, then deepest empty dirs');
    assert.deepEqual(listing(at(r, 'atlas')), ['Alpha', 'Alpha/Empty', 'Alpha/Fresh', 'Alpha/a.md', 'Beta', 'Beta/Sub', 'Beta/Sub/deep.md',
      'Beta/b.md', 'top.md']);
    assert.deepEqual(pull(r, next, 200), {});
    assert.deepEqual(collect(r, 200), Object.fromEntries(journals(r).map((j) => [j.id, 'unchanged'])), 'retired leaves are not reported as loss');
  });
  for (const kind of ['file', 'owner']) {
    for (const fault of ['staged', 'planned', 'held-one', 'held', 'published-one', 'published', 'baseline', 'complete']) {
      group(`${kind} ${fault}: completion time is the durable local completion after baseline settlement; replay never resets it`, () => {
        const r = fixture(), tree = baseline(r);
        const next = kind === 'file' ? edit(r, tree, { deep: 'deep-2' }) : edit(r, structural(r, tree), { a: 'alpha-2' });
        const label = kind === 'file' ? 'Alpha/Sub/deep.md' : 'alpha,beta';
        killed(pullChild(r, next, 100, fault));
        if (fault !== 'complete') {
          const early = retire(r, 100000);
          assert(Object.values(early).every((s) => s === 'pinned-incomplete'), JSON.stringify(early));
          assert.equal(Object.keys(early).length, fault === 'staged' ? 0 : 1);
        }
        assert.deepEqual(pull(r, next, 150), fault === 'complete' ? {} : { [label]: 'completed' });
        const completedAt = fault === 'complete' ? 100 : 150;
        assert.equal(op(r, label).completedAt, completedAt);
        assert.deepEqual(pull(r, next, 400), {});
        assert.equal(op(r, label).completedAt, completedAt, 'receipt replay does not reset completion');
        assert.deepEqual(statuses(retire(r, completedAt + 9)), ['waiting']);
        assert.notDeepEqual(fs.readdirSync(held(r, label)), []);
        assert.deepEqual(statuses(retire(r, completedAt + 10)), ['retired']);
        assert.deepEqual(fs.readdirSync(held(r, label)), []);
      });
    }
  }
  group('legacy complete journals without sound completion time stop for review; held originals stay', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
    const j = op(r, 'Alpha/Sub/deep.md'), file = at(state(r), 'ops', j.id);
    for (const completedAt of [undefined, '100', true, -1, 1.5]) {
      save(file, 'journal.json', { ...j, completedAt });
      assert.deepEqual(retire(r, 100000), { [j.id]: 'completion-review' });
      assert.deepEqual(collect(r, 100000), { [j.id]: 'unchanged' }, 'legacy collect still captures-or-reports, never records timing');
      assert.equal(read(r, `state/ops/${j.id}/held/deep.md`), 'deep');
      assert.equal(load(file, 'journal.json').retirement, undefined);
    }
  });
  group('successive installations of one entry each get an independent grace from their own completion', () => {
    const r = fixture(), tree = baseline(r), first = edit(r, tree, { deep: 'deep-2' });
    pull(r, first, 100);
    pull(r, edit(r, first, { deep: 'deep-3' }), 200);
    const [one, two] = journals(r).sort((x, y) => x.completedAt - y.completedAt).map((j) => j.id);
    assert.deepEqual(retire(r, 200, 50), { [one]: 'retired', [two]: 'waiting' });
    assert.deepEqual(retire(r, 249, 50), { [one]: 'retired', [two]: 'waiting' });
    assert.equal(read(r, `state/ops/${two}/held/deep.md`), 'deep-2');
    assert.deepEqual(retire(r, 250, 50), { [one]: 'retired', [two]: 'retired' });
  });
  group('cancelled and occupied/unfinished operations stay pinned with their originals regardless of age', () => {
    const r = fixture(), tree = baseline(r);
    assert.deepEqual(pull(r, edit(r, tree, { deep: 'deep-2' }), 100, 'dirty-before-hold'), { 'Alpha/Sub/deep.md': 'changed-tree' });
    assert.deepEqual(pull(r, edit(r, tree, { g: 'gamma-2' }), 100, 'occupy-at-publish'), { 'Gamma/g.md': 'occupied' });
    assert.deepEqual(statuses(retire(r, 10 ** 9)), ['pinned-incomplete', 'pinned-incomplete']);
    assert.equal(read(held(r, 'Gamma/g.md'), 'g.md'), 'gamma');
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep!');
  });
  group('late descriptor writes: A->B->A each reset grace only after a durable snapshot; repeated unchanged scans do not; candidates outlive the original', () => {
    const r = fixture(), tree = baseline(r);
    const fd = fs.openSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'r+');
    try {
      pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
      const id = op(r, 'Alpha/Sub/deep.md').id;
      const write = (body) => { fs.ftruncateSync(fd, 0); fs.writeSync(fd, body, 0); fs.fsyncSync(fd); };
      assert.deepEqual(retire(r, 105), { [id]: 'waiting' });
      write('B');
      assert.deepEqual(retire(r, 107), { [id]: 'captured' });
      assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 107);
      const [request] = requests(r);
      assert.deepEqual(request.operations, [{ op: 'edit', entry: 'deep', expected: 0, hash: hash('B') }], 'bound to the pre-install version');
      for (const now of [108, 110, 116]) assert.deepEqual(retire(r, now), { [id]: 'waiting' });
      assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 107, 'unchanged scans do not reset grace');
      assert.deepEqual(collect(r, 116), { [id]: 'captured' }, 'existing collector output unchanged');
      write('deep');
      assert.deepEqual(retire(r, 117), { [id]: 'captured' }, 'a revert is an observed change too');
      assert.deepEqual(requests(r), [request], 'the revert is the snapshotted original, not a new request; B stays frozen');
      // SYNTHETIC unresolved outcome (no hub here): an unresolved candidate must not pin its already-safe original.
      save(at(state(r), 'held-outcomes'), `${request.id.replaceAll(':', '_')}.json`, { kind: 'conflict', reason: 'stale-content' });
      assert.deepEqual(retire(r, 126), { [id]: 'waiting' });
      assert.deepEqual(retire(r, 127), { [id]: 'retired' });
      assert(captured(r, 'B') && captured(r, 'deep'));
      assert.deepEqual(requests(r), [request]);
      assert.deepEqual(record(r, 'Alpha/Sub/deep.md').snapshots, [hash('B'), hash('deep')].sort());
      assert.deepEqual(collect(r, 128), { [id]: 'unchanged' });
      write('lost');
      assert.equal(fs.fstatSync(fd).nlink, 0);
      assert.deepEqual(collect(r, 129), { [id]: 'unchanged' });
      assert.deepEqual(retire(r, 1000), { [id]: 'retired' });
      assert(!captured(r, 'lost') && requests(r).length === 1);
      limits++;
      console.log('LIMIT after-retirement descriptor write: completed save exists only in the unlinked inode; closing its last handle loses it');
    } finally { fs.closeSync(fd); }
  });
  group('recorded capture/request integrity, capacity and journal failures stop retirement and keep the original', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
    const { id } = op(r, 'Alpha/Sub/deep.md'), heldFile = at(state(r), 'ops', id, 'held', 'deep.md');
    assert.deepEqual(retire(r, 100), { [id]: 'waiting' }, 'snapshots the original');
    rewrite(heldFile, 'B');
    let before = record(r, 'Alpha/Sub/deep.md');
    assert.deepEqual(retire(r, 101, 10, 'capture-capacity'), { [id]: 'io-review:28' });
    // The only durable change is the pre-capture observing marker: pending intent, no grace restart, nothing removed.
    assert.deepEqual(record(r, 'Alpha/Sub/deep.md'), { ...before, observing: 101 });
    assert.equal(requests(r).length, 0, 'no request before its bytes are durable');
    assert.deepEqual(retire(r, 102, 10, 'journal-capacity'), { [id]: 'io-review:28' });
    assert.deepEqual(record(r, 'Alpha/Sub/deep.md'), { ...before, observing: 101 }, 'grace is not reset by an unrecorded capture');
    assert.deepEqual(retire(r, 103), { [id]: 'captured' });
    assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 103);
    assert.equal(record(r, 'Alpha/Sub/deep.md').observing, undefined, 'settled with the observation record');
    fs.writeFileSync(at(state(r), `captures/${hash('deep')}`), 'bad');
    assert.deepEqual(retire(r, 1000), { [id]: 'capture-corrupt-review' }, 'a superseded original snapshot (no request) is verified too');
    assert.equal(read(r, `state/ops/${id}/held/deep.md`), 'B');
    fs.writeFileSync(at(state(r), `captures/${hash('deep')}`), 'deep');
    // Recorded evidence of the CURRENT bytes must be verified before capture could silently recreate it.
    const current = fs.readdirSync(at(state(r), 'held-requests'))[0];
    for (const [label, aside, expected] of [['missing current capture', `captures/${hash('B')}`, 'capture-missing-review'],
      ['missing current request', `held-requests/${current}`, 'request-review']]) {
      fs.renameSync(at(state(r), aside), at(r, 'aside'));
      assert.deepEqual(retire(r, 1000), { [id]: expected }, label);
      assert.deepEqual(collect(r, 1000), { [id]: expected }, label);
      assert(!exists(r, `state/${aside}`), `${label}: not recreated`);
      assert.equal(read(r, `state/ops/${id}/held/deep.md`), 'B', label);
      fs.renameSync(at(r, 'aside'), at(state(r), aside));
    }
    rewrite(heldFile, 'deep');
    assert.deepEqual(retire(r, 104), { [id]: 'captured' });
    const name = fs.readdirSync(at(state(r), 'held-requests'))[0], frozen = load(at(state(r), 'held-requests'), name);
    const cases = [
      ['corrupt current snapshot', () => fs.writeFileSync(at(state(r), `captures/${hash('deep')}`), 'bad'), 'capture-corrupt-review',
        () => fs.writeFileSync(at(state(r), `captures/${hash('deep')}`), 'deep')],
      ['corrupt earlier candidate', () => fs.writeFileSync(at(state(r), `captures/${hash('B')}`), 'bad'), 'capture-corrupt-review',
        () => fs.writeFileSync(at(state(r), `captures/${hash('B')}`), 'B')],
      ['missing earlier candidate', () => fs.renameSync(at(state(r), `captures/${hash('B')}`), at(r, 'aside')), 'capture-missing-review',
        () => fs.renameSync(at(r, 'aside'), at(state(r), `captures/${hash('B')}`))],
      ['changed frozen request', () => save(at(state(r), 'held-requests'), name, { ...frozen, operations: [{ ...frozen.operations[0], expected: 1 }] }),
        'request-review', () => save(at(state(r), 'held-requests'), name, frozen)],
      ['missing frozen request', () => fs.renameSync(at(state(r), 'held-requests', name), at(r, 'aside')), 'request-review',
        () => fs.renameSync(at(r, 'aside'), at(state(r), 'held-requests', name))]];
    for (const [label, damage, expected, repair] of cases) {
      damage();
      before = op(r, 'Alpha/Sub/deep.md');
      assert.deepEqual(retire(r, 1000), { [id]: expected }, label);
      assert.equal(read(r, `state/ops/${id}/held/deep.md`), 'deep', label);
      assert.deepEqual(op(r, 'Alpha/Sub/deep.md'), before, label);
      repair();
    }
    for (const [problem, damage, expected, repair] of [
      ['root', () => { fs.renameSync(at(r, 'atlas'), at(r, 'displaced')); fs.mkdirSync(at(r, 'atlas')); }, 'root-review',
        () => { fs.rmdirSync(at(r, 'atlas')); fs.renameSync(at(r, 'displaced'), at(r, 'atlas')); }],
      ['config', () => fs.writeFileSync(at(state(r), 'config.json'), '{"threshold":20}'), 'config-review',
        () => fs.writeFileSync(at(state(r), 'config.json'), JSON.stringify({ threshold: 10 }))],
      ['baseline', () => fs.renameSync(at(state(r), 'baseline.json'), at(r, 'baseline.json')), 'baseline-review',
        () => fs.renameSync(at(r, 'baseline.json'), at(state(r), 'baseline.json'))],
      ['recovery-pin', () => fs.writeFileSync(at(state(r), 'recovery-pin'), ''), 'pinned-recovery', () => fs.unlinkSync(at(state(r), 'recovery-pin'))]]) {
      damage();
      assert.deepEqual(retire(r, 1000), { '*': expected }, problem);
      assert.equal(read(r, `state/ops/${id}/held/deep.md`), 'deep', problem);
      repair();
    }
    assert.deepEqual(retire(r, 1000), { [id]: 'retired' });
    assert(captured(r, 'B') && captured(r, 'deep'));
  });
  group('invalid clocks/grace are refused before any mutation; rollback before recorded completion/change stops', () => {
    const r = fixture(), tree = baseline(r);
    for (const now of [-1, 1.5, true, null, '5', 1e300]) assert.deepEqual(pull(r, edit(r, tree, { deep: 'deep-2' }), now), { '*': 'clock-review' }, String(now));
    const raw = (action, text) => ok(spawnSync('python3', ['-B', worker, action, r], { input: text, encoding: 'utf8' }));
    assert.deepEqual(raw('pull', `{"tree": {}, "objects": "", "now": NaN}`), { '*': 'clock-review' });
    assert.equal(journals(r).length, 0);
    pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
    const before = journals(r);
    for (const now of [-1, 1.5, true, null, '5', 1e300]) assert.deepEqual(retire(r, now), { '*': 'clock-review' }, String(now));
    assert.deepEqual(raw('retire', '{"now": NaN, "grace": 10}'), { '*': 'clock-review' });
    assert.deepEqual(raw('retire', '{"now": Infinity, "grace": 10}'), { '*': 'clock-review' });
    for (const grace of [0, -5, 2.5, false, null, '10']) assert.deepEqual(retire(r, 200, grace), { '*': 'grace-review' }, String(grace));
    const { id } = before[0];
    assert.deepEqual(retire(r, 99), { [id]: 'clock-rollback-review' });
    assert.deepEqual(journals(r), before, 'nothing recorded by refused cycles');
    rewrite(at(state(r), 'ops', id, 'held', 'deep.md'), 'B');
    assert.deepEqual(retire(r, 120), { [id]: 'captured' });
    assert.deepEqual(retire(r, 119), { [id]: 'clock-rollback-review' });
    assert.deepEqual(retire(r, 129), { [id]: 'waiting' });
    assert.equal(read(r, `state/ops/${id}/held/deep.md`), 'B');
  });
  for (const fault of ['retire-snapshot', 'retire-recorded']) {
    group(`${fault}: SIGKILL around snapshot/record of a changed held original recovers one frozen request and resets grace once`, () => {
      const r = fixture(), tree = baseline(r);
      pull(r, structural(r, tree), 100);
      const { id } = op(r, 'alpha,beta');
      rewrite(at(held(r, 'alpha,beta'), 'Alpha/a.md'), 'late');
      killed(retireChild(r, 105, 10, fault));
      assert.deepEqual(retire(r, 106), { [id]: fault === 'retire-snapshot' ? 'captured' : 'waiting' });
      assert.equal(record(r, 'alpha,beta').changedAt, fault === 'retire-snapshot' ? 106 : 105);
      assert.deepEqual(requests(r).map((q) => q.operations), [[{ op: 'edit', entry: 'a', expected: 0, hash: hash('late') }]]);
      assert.deepEqual(retire(r, 125), { [id]: 'retired' });
      assert(captured(r, 'late') && captured(r, 'deep') && captured(r, 'beta-b'));
    });
  }
  for (const fault of ['retire-intent', 'unlink-intent', 'unlinked-unflushed', 'leaf-unlinked', 'rmdir-unflushed', 'leaf-recorded', 'dir-removed', 'dir-recorded', 'retired']) {
    group(`${fault}: SIGKILL during retirement recovers in a fresh process; partial progress keeps collect quiet and captures intact`, () => {
      const r = fixture(), tree = baseline(r);
      pull(r, structural(r, tree), 100);
      const { id } = op(r, 'alpha,beta');
      killed(retireChild(r, 110, 10, fault));
      assert.deepEqual(collect(r, 110), { [id]: 'unchanged' }, 'partial retirement is not loss or a new capture');
      assert.deepEqual(retire(r, 110), { [id]: 'retired' });
      assert.deepEqual(fs.readdirSync(held(r, 'alpha,beta')), []);
      assert.equal(requests(r).length, 0);
      assert(['alpha-a', 'deep', 'beta-b'].every((body) => captured(r, body)));
      assert.deepEqual(collect(r, 111), { [id]: 'unchanged' });
    });
  }
  group('changed surviving original after a persisted retirement intent is captured and deferred, not unlinked on the old intent', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, structural(r, tree), 100);
    const { id } = op(r, 'alpha,beta'), file = at(held(r, 'alpha,beta'), 'Alpha/a.md'), original = ino(held(r, 'alpha,beta'), 'Alpha/a.md');
    killed(retireChild(r, 110, 10, 'retire-intent'));
    rewrite(file, 'edit');
    assert.deepEqual(retire(r, 111), { [id]: 'captured' });
    assert.equal(ino(held(r, 'alpha,beta'), 'Alpha/a.md'), original);
    assert.equal(record(r, 'alpha,beta').phase, 'held');
    assert.deepEqual(retire(r, 120), { [id]: 'waiting' });
    assert.deepEqual(retire(r, 121), { [id]: 'retired' });
    assert(captured(r, 'edit'));
  });
  group('crash after unlink before its progress record: a recreated name is never adopted; it survives and stops', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, structural(r, tree), 100);
    const { id } = op(r, 'alpha,beta'), file = at(held(r, 'alpha,beta'), 'Alpha/Sub/deep.md'), original = fs.statSync(file).ino;
    killed(retireChild(r, 110, 10, 'leaf-unlinked'));
    assert(!fs.existsSync(file));
    fs.writeFileSync(file, 'imposter');
    console.log(`INFO recreated held leaf ${fs.statSync(file).ino === original ? 'REUSED' : 'did not reuse'} the unlinked inode number`);
    assert.deepEqual(collect(r, 111), { [id]: 'held-review' });
    assert.deepEqual(retire(r, 111), { [id]: 'held-review' });
    assert.deepEqual(retire(r, 112), { [id]: 'held-review' });
    assert.equal(fs.readFileSync(file, 'utf8'), 'imposter');
    assert(!captured(r, 'imposter'));
    fs.unlinkSync(file); // Operator review removed the stray file; retirement then resumes from its intent.
    assert.deepEqual(retire(r, 113), { [id]: 'retired' });
  });
  for (const late of ['new-file', 'git', 'symlink', 'replaced']) {
    group(`late ${late} inside a held tree survives and stops retirement before any unlink`, () => {
      const r = fixture(), tree = baseline(r);
      pull(r, structural(r, tree), 100);
      const { id } = op(r, 'alpha,beta'), dir = held(r, 'alpha,beta');
      if (late === 'new-file') fs.writeFileSync(at(dir, 'Alpha/Sub/new.md'), 'new');
      if (late === 'git') { fs.mkdirSync(at(dir, 'Alpha/.git')); fs.writeFileSync(at(dir, 'Alpha/.git/config'), 'git'); }
      if (late === 'symlink') fs.symlinkSync(state(r), at(dir, 'Beta/link'));
      if (late === 'replaced') { fs.writeFileSync(at(dir, 'Beta/b.tmp'), 'beta-b'); fs.renameSync(at(dir, 'Beta/b.tmp'), at(dir, 'Beta/b.md')); }
      const before = listing(dir);
      const expected = { 'new-file': 'held-review', git: 'excluded-review', symlink: 'unsupported-kind', replaced: 'held-review' }[late];
      assert.deepEqual(retire(r, 1000), { [id]: expected });
      assert.deepEqual(listing(dir), before);
      assert.equal(record(r, 'alpha,beta'), undefined, 'nothing recorded or unlinked');
    });
  }
  group('collect-only capture then revert: the collector records the observation, so the revert restarts grace', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
    const { id } = op(r, 'Alpha/Sub/deep.md'), file = at(state(r), 'ops', id, 'held', 'deep.md');
    rewrite(file, 'B');
    assert.deepEqual(collect(r, 109), { [id]: 'captured' });
    assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 109);
    assert.deepEqual(collect(r, 109), { [id]: 'captured' });
    rewrite(file, 'deep');
    assert.deepEqual(retire(r, 110), { [id]: 'captured' }, 'the revert to A is an observed change after B');
    for (const now of [111, 115, 119]) assert.deepEqual(retire(r, now), { [id]: 'waiting' });
    assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 110, 'unchanged scans do not extend grace');
    assert.deepEqual(retire(r, 120), { [id]: 'retired' });
    assert(captured(r, 'B') && requests(r).length === 1);
  });
  for (const via of ['collect', 'retire']) {
    group(`${via}: SIGKILL after bytes+request are durable but before the observation record, then revert: grace still restarts`, () => {
      const r = fixture(), tree = baseline(r);
      pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
      const { id } = op(r, 'Alpha/Sub/deep.md'), file = at(state(r), 'ops', id, 'held', 'deep.md');
      rewrite(file, 'B');
      killed(via === 'collect' ? collectChild(r, 109, 'retire-snapshot') : retireChild(r, 109, 10, 'retire-snapshot'));
      assert.equal(requests(r).length, 1);
      assert.equal(record(r, 'Alpha/Sub/deep.md').observing, 109, 'durable observation-in-progress evidence');
      assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 100, 'not yet recorded as changed');
      rewrite(file, 'deep');
      assert.deepEqual(retire(r, 110), { [id]: 'captured' }, 'an unrecorded frozen request restarts grace');
      assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 110);
      assert.deepEqual(retire(r, 119), { [id]: 'waiting' });
      assert.deepEqual(retire(r, 120), { [id]: 'retired' });
      assert(captured(r, 'B'));
    });
  }
  group('interrupted capture rename and failed capture-directory flush: reused bytes are flushed again before retirement relies on them', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
    const { id } = op(r, 'Alpha/Sub/deep.md');
    assert.deepEqual(retire(r, 100), { [id]: 'waiting' });
    rewrite(at(state(r), 'ops', id, 'held', 'deep.md'), 'C');
    killed(retireChild(r, 101, 10, 'capture-renamed'));
    assert(captured(r, 'C') && requests(r).length === 0);
    const before = op(r, 'Alpha/Sub/deep.md');
    assert.equal(before.retirement.observing, 101);
    assert.deepEqual(retire(r, 101, 10, 'capture-dir-fsync'), { [id]: 'io-review:5' });
    assert.deepEqual(op(r, 'Alpha/Sub/deep.md'), before);
    assert.equal(requests(r).length, 0, 'no request until the reused capture is flushed');
    const run = traced('retire', r, { now: 102, grace: 10 });
    assert.deepEqual(run.result, { [id]: 'captured' });
    assert(run.before(at(state(r), 'captures'), at(state(r), 'ops', id)), 'reused capture directory flushed before the journal relies on it');
    assert(run.before(at(state(r), `captures/${hash('C')}`), at(state(r), 'ops', id)));
    assert.equal(requests(r).length, 1);
    assert.deepEqual(retire(r, 112), { [id]: 'retired' });
    assert(captured(r, 'C'));
  });
  for (const via of ['collect', 'retire']) {
    group(`${via}: interrupted observation reusing an existing request (A100, B101, A102, B109 SIGKILL, revert A) still restarts grace`, () => {
      const r = fixture(), tree = baseline(r);
      pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
      const { id } = op(r, 'Alpha/Sub/deep.md'), file = at(state(r), 'ops', id, 'held', 'deep.md');
      const observe = (now) => (via === 'collect' ? collect(r, now) : retire(r, now));
      rewrite(file, 'B');
      assert.deepEqual(observe(101), { [id]: 'captured' });
      const frozenRequests = requests(r);
      rewrite(file, 'deep');
      observe(102);
      assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 102);
      rewrite(file, 'B');
      killed(via === 'collect' ? collectChild(r, 109, 'retire-snapshot') : retireChild(r, 109, 10, 'retire-snapshot'));
      assert.deepEqual(requests(r), frozenRequests, 'the same frozen request identity/precondition is reused, not a new one');
      assert.equal(record(r, 'Alpha/Sub/deep.md').observing, 109);
      rewrite(file, 'deep');
      assert.deepEqual(retire(r, 112), { [id]: 'captured' }, 'the interrupted observation restarts grace');
      assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 112);
      assert.deepEqual(retire(r, 121), { [id]: 'waiting' });
      assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 112, 'unchanged scans do not extend grace');
      assert.deepEqual(retire(r, 122), { [id]: 'retired' });
      assert.deepEqual(requests(r), frozenRequests);
      assert.deepEqual(frozenRequests[0].operations, [{ op: 'edit', entry: 'deep', expected: 0, hash: hash('B') }]);
    });
  }
  for (const via of ['collect', 'retire']) {
    group(`${via}: interrupted observation of baseline bytes after B preserves grace when B returns`, () => {
      const r = fixture(), tree = baseline(r);
      pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
      const label = 'Alpha/Sub/deep.md', { id } = op(r, label), file = at(state(r), 'ops', id, 'held', 'deep.md');
      assert.deepEqual(retire(r, 100), { [id]: 'waiting' });
      rewrite(file, 'B');
      assert.deepEqual(retire(r, 101), { [id]: 'captured' });
      const frozenRequests = requests(r);
      rewrite(file, 'deep');
      killed(via === 'collect' ? collectChild(r, 109, 'retire-snapshot') : retireChild(r, 109, 10, 'retire-snapshot'));
      rewrite(file, 'B');
      assert.deepEqual(retire(r, 111), { [id]: 'captured' }, 'returning to installation bytes is still a changed observation');
      assert.equal(record(r, label).changedAt, 111);
      assert.deepEqual(retire(r, 120), { [id]: 'waiting' });
      assert.deepEqual(retire(r, 121), { [id]: 'retired' });
      assert.deepEqual(requests(r), frozenRequests);
      assert(captured(r, 'deep') && captured(r, 'B'));
    });
  }
  group('collect rejects a clock behind recorded timing before settlement, capture or any write', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
    const { id } = op(r, 'Alpha/Sub/deep.md'), file = at(state(r), 'ops', id, 'held', 'deep.md');
    rewrite(file, 'B');
    assert.deepEqual(collect(r, 120), { [id]: 'captured' });
    rewrite(file, 'C');
    const snapshot = () => [op(r, 'Alpha/Sub/deep.md'), listing(at(state(r), 'captures')), listing(at(state(r), 'held-requests'))];
    const before = snapshot();
    assert.deepEqual(collect(r, 119), { [id]: 'clock-rollback-review' });
    assert.deepEqual(collect(r, 99), { [id]: 'clock-rollback-review' });
    assert.deepEqual(snapshot(), before, 'no capture, request or journal write');
    assert.deepEqual(collect(r, 121), { [id]: 'captured' });
    assert.equal(record(r, 'Alpha/Sub/deep.md').changedAt, 121);
  });
  group('recovered request adoption: request file and directory are flushed before the journal records it, even after a revert', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
    const { id } = op(r, 'Alpha/Sub/deep.md'), file = at(state(r), 'ops', id, 'held', 'deep.md');
    assert.deepEqual(retire(r, 100), { [id]: 'waiting' });
    rewrite(file, 'B');
    killed(retireChild(r, 101, 10, 'retire-snapshot'));
    rewrite(file, 'deep');
    const [name] = fs.readdirSync(at(state(r), 'held-requests'));
    assert.deepEqual(retire(r, 110, 10, 'request-dir-fsync'), { [id]: 'io-review:5' });
    assert.deepEqual(record(r, 'Alpha/Sub/deep.md').requests, [], 'not adopted while its directory flush failed');
    assert.equal(record(r, 'Alpha/Sub/deep.md').observing, 101);
    const run = traced('retire', r, { now: 110, grace: 10 });
    assert.deepEqual(run.result, { [id]: 'captured' });
    assert.deepEqual(record(r, 'Alpha/Sub/deep.md').requests, [name]);
    assert(run.before(at(state(r), 'held-requests', name), at(state(r), 'ops', id)), 'request file flushed before adoption');
    assert(run.before(at(state(r), 'held-requests'), at(state(r), 'ops', id)), 'request directory flushed before adoption');
    assert.deepEqual(retire(r, 120), { [id]: 'retired' });
  });
  group('recovered unlink: the pinned parent is flushed before the removal is recorded (observed fsync order)', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
    const { id } = op(r, 'Alpha/Sub/deep.md'), dir = at(state(r), 'ops', id, 'held');
    killed(retireChild(r, 110, 10, 'unlinked-unflushed'));
    assert(!fs.existsSync(at(dir, 'deep.md')));
    const run = traced('retire', r, { now: 110, grace: 10 });
    assert.deepEqual(run.result, { [id]: 'retired' });
    assert(run.before(dir, at(state(r), 'ops', id)), 'held parent fsync precedes the journal commit');
  });
  group('a change between snapshot and the final pre-unlink read defers that unlink; the next cycle captures it', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, edit(r, tree, { deep: 'deep-2' }), 100);
    const { id } = op(r, 'Alpha/Sub/deep.md');
    assert.deepEqual(retire(r, 110, 10, 'edit-before-final-read'), { [id]: 'changed-tree' });
    assert.equal(read(r, `state/ops/${id}/held/deep.md`), 'deep!');
    assert.deepEqual(retire(r, 111), { [id]: 'captured' });
    assert.deepEqual(requests(r).map((q) => q.operations[0].hash), [hash('deep!')]);
    assert.deepEqual(retire(r, 120), { [id]: 'waiting' });
    assert.deepEqual(retire(r, 121), { [id]: 'retired' });
  });
  group('late .git created at rmdir: empty-only removal keeps it; the changed in-flight directory stays stopped', () => {
    const r = fixture(), tree = baseline(r);
    pull(r, structural(r, tree), 100);
    const { id } = op(r, 'alpha,beta'), dir = held(r, 'alpha,beta');
    assert.deepEqual(retire(r, 110, 10, 'git-at-rmdir'), { [id]: 'nonempty-review' });
    assert(fs.statSync(at(dir, 'Alpha/Empty/.git')).isDirectory());
    assert.deepEqual(retire(r, 111), { [id]: 'held-review' });
    assert.deepEqual(collect(r, 112), { [id]: 'held-review' });
    assert(fs.statSync(at(dir, 'Alpha/Empty/.git')).isDirectory());
    assert.equal(record(r, 'alpha,beta').phase, 'retiring');
  });
  group('real clock by default; omitted grace is the 604800-second default', () => {
    const r = fixture(), tree = baseline(r), start = Math.floor(Date.now() / 1000);
    pull(r, edit(r, tree, { deep: 'deep-2' }));
    const { id, completedAt } = op(r, 'Alpha/Sub/deep.md');
    assert(completedAt >= start && completedAt <= Math.ceil(Date.now() / 1000), String(completedAt));
    assert.deepEqual(retire(r, undefined, OMIT), { [id]: 'waiting' });
    assert.deepEqual(retire(r, completedAt + GRACE - 1, OMIT), { [id]: 'waiting' });
    assert.deepEqual(retire(r, completedAt + GRACE, OMIT), { [id]: 'retired' });
  });
  console.log(failed.length ? `FAIL ${failed.length}: ${failed.join(' | ')}`
    : `PASS ${groups} database-free incoming-retirement groups, ${limits} labelled LIMIT; injected clock, SIGKILL only, no Postgres, Mac or power-loss proof`);
  return failed.length ? 1 : 0;
}

// ---- Bounded storage workload: real worker pulls/collect/retire on a fixed synthetic tree. ----
function usage(dirs) {
  // Logical bytes, allocated blocks and unique inodes per category; hard links are counted once per category.
  const out = {};
  for (const [name, roots] of Object.entries(dirs)) {
    const seen = new Set();
    let files = 0, logical = 0, allocated = 0;
    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      const paths = fs.lstatSync(root).isDirectory() ? fs.readdirSync(root, { recursive: true }).map((rel) => at(root, rel)) : [root];
      for (const file of paths) {
        const s = fs.lstatSync(file, { bigint: true });
        if (!s.isFile() || seen.has(`${s.dev}:${s.ino}`)) continue;
        seen.add(`${s.dev}:${s.ino}`); files++; logical += Number(s.size); allocated += Number(s.blocks) * 512;
      }
    }
    out[name] = { files, logical, allocated };
  }
  return out;
}
function categories(r) {
  const ops = at(state(r), 'ops'), names = fs.readdirSync(ops);
  return { live: [at(r, 'atlas')], held: names.map((n) => at(ops, n, 'held')), staged: names.map((n) => at(ops, n, 'staged')),
    captures: [at(state(r), 'captures')], outgoingObjects: [at(state(r), 'objects')],
    metadata: [...names.map((n) => at(ops, n, 'journal.json')), at(state(r), 'baseline.json'), at(state(r), 'held-requests')] };
}
function measure(r) {
  const parts = usage(categories(r));
  // Unique REGULAR-FILE inodes across atlas/ and state/ (st_blocks once each); excludes directories and filesystem
  // overhead, so it is not physical capacity. Hub excluded.
  const total = usage({ replica: [at(r, 'atlas'), state(r)] }).replica;
  return { ...parts, replicaUniqueRegularFiles: total };
}
function instrumented(action, r, input) {
  // Linux-only syscall write accounting for one worker process: /proc/self/io wchar at exit (payload + metadata writes).
  const wrapper = `import atexit, runpy, sys
def report():
    try: sys.stderr.write("WCHAR " + [l for l in open("/proc/self/io") if l.startswith("wchar")][0].split()[1] + "\\n")
    except OSError: sys.stderr.write("WCHAR unavailable\\n")
atexit.register(report)
sys.path.insert(0, ${JSON.stringify(path.dirname(worker))})
sys.argv = [${JSON.stringify(worker)}, ${JSON.stringify(action)}, ${JSON.stringify(r)}]
runpy.run_path(sys.argv[0], run_name="__main__")`;
  const c = spawnSync('python3', ['-B', '-c', wrapper], { input: JSON.stringify(input), encoding: 'utf8', timeout: 600000 });
  assert.equal(c.status, 0, c.stderr);
  const wchar = /WCHAR (\d+)/.exec(c.stderr);
  return { result: JSON.parse(c.stdout), wchar: wchar ? Number(wchar[1]) : null };
}
function workload({ files = 32, size = 64 * 1024, iterations = 6, lates = 2 } = {}) {
  console.log(JSON.stringify({ workload: { files, size, iterations, lates, grace: 10 }, node: process.version, platform: process.platform,
    kernel: os.release(), python: spawnSync('python3', ['--version'], { encoding: 'utf8' }).stdout.trim() }));
  const results = {};
  for (const mode of ['isolated', 'structural']) {
    const r = fixture('os-sync-PROTOTYPE-incoming-workload-');
    let tree = baseline(r), now = 100, wchar = 0, changed = 0;
    // A fixed owner Proj/ with `files` files of `size` deterministic bytes.
    fs.mkdirSync(at(r, 'atlas/Proj'));
    tree.proj = entry(r, 'root', 'Proj', 'dir');
    const body = (i, v) => Buffer.alloc(size, `${mode}-${i}-${v}-`);
    for (let i = 0; i < files; i++) {
      fs.writeFileSync(at(r, `atlas/Proj/f${i}.md`), body(i, 0));
      tree[`f${i}`] = entry(r, 'proj', `f${i}.md`, 'file', body(i, 0));
    }
    save(state(r), 'baseline.json', { ...load(state(r), 'baseline.json'), tree });
    for (let k = 1; k <= iterations; k++) {
      // Each iteration changes ONE file's bytes; structural mode also adds an empty folder, forcing whole-owner replacement.
      const i = k % files, next = edit(r, tree, { [`f${i}`]: body(i, k) });
      if (mode === 'structural') next[`d${k}`] = entry(r, 'proj', `D${k}`, 'dir');
      const run = instrumented('pull', r, { tree: next, objects: at(hub(r), 'objects'), now: now += 1 });
      assert(Object.values(run.result).every((s) => s === 'completed'), JSON.stringify(run.result));
      wchar += run.wchar ?? NaN; changed += size; tree = next;
    }
    // Observed late captures: in-place writes to the first `lates` held originals, in completion order.
    const heldFiles = journals(r).sort((x, y) => x.completedAt - y.completedAt)
      .flatMap((j) => Object.keys(j.old).filter((n) => j.old[n][0] === 'file').map((n) => at(state(r), 'ops', j.id, 'held', n)));
    heldFiles.slice(0, lates).forEach((file, v) => rewrite(file, Buffer.alloc(size, `late-${v}-`)));
    const late = collect(r, now);
    assert(Object.values(late).some((s) => s.split(',').includes('captured')), `${mode} ${JSON.stringify(late)}`);
    const pulled = measure(r);
    const snap = instrumented('retire', r, { now: now += 1, grace: 10 });
    assert(Object.values(snap.result).every((s) => ['waiting', 'captured'].includes(s)), JSON.stringify(snap.result));
    const beforeGrace = measure(r);
    const done = instrumented('retire', r, { now: now += 20, grace: 10 });
    assert(Object.values(done.result).every((s) => s === 'retired'), JSON.stringify(done.result));
    const afterRetirement = measure(r);
    const candidates = requests(r);
    assert.equal(candidates.length, lates);
    for (const q of candidates) assert(exists(r, `state/captures/${q.operations[0].hash}`), 'retirement never removes candidate bytes');
    assert.equal(afterRetirement.held.files, 0);
    results[mode] = { pullWchar: wchar, changedPayload: changed, pullWriteAmplification: +(wchar / changed).toFixed(2),
      snapshotRetireWchar: snap.wchar, retireWchar: done.wchar, journals: journals(r).length, requests: candidates.length,
      afterPulls: pulled, beforeGrace, afterRetirement };
  }
  console.log(JSON.stringify(results, null, 1));
  return 0;
}

// ---- PARENT-RUN Postgres mode (--db): retirement around the existing real collect/admit/receipt handoff. ----
function database() {
  assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway', 'refuse a container without the scratch label');
  const root = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-retire-db-')), hubDir = at(root, 'hub');
  fixtures.push(root);
  const counts = () => sql('SELECT (SELECT count(*) FROM directory_revisions), (SELECT count(*) FROM receipts);');
  let ownsSchema = false;
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(), containerCli,
      python: spawnSync('python3', ['--version'], { encoding: 'utf8' }).stdout.trim(), postgres: sql('SELECT version();'),
      fsync: sql('SHOW fsync;'), synchronous_commit: sql('SHOW synchronous_commit;') }));
    sql(fs.readFileSync(new URL('./directory-state.sql', import.meta.url), 'utf8'));
    ownsSchema = true;
    fs.mkdirSync(at(hubDir, 'objects'), { recursive: true }); flush(hubDir);
    const node = (parent, name, kind, body) => ({ parent, name, kind, content: 0, place: 0,
      hash: body === undefined ? null : store(hubDir, body), deleted: false });
    const tree = { root: node(null, '', 'dir'), alpha: node('root', 'Alpha', 'dir'), a: node('alpha', 'a.md', 'file', 'alpha-a'),
      gamma: node('root', 'Gamma', 'dir'), g: node('gamma', 'g.md', 'file', 'gamma') };
    sql(`UPDATE directory_state SET generation = 10, tree = ${literal(tree)};
      INSERT INTO directory_revisions SELECT generation, tree FROM directory_state;`);
    repair(hubDir);
    const r = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-retire-db-replica-'));
    fixtures.push(r);
    fs.cpSync(at(hubDir, 'atlas'), at(r, 'atlas'), { recursive: true });
    for (const d of ['ops', 'objects', 'captures', 'held-requests', 'held-outcomes', 'outbox', 'outcomes', 'sent']) fs.mkdirSync(at(state(r), d), { recursive: true });
    const config = JSON.stringify({ threshold: 10 });
    fs.writeFileSync(at(state(r), 'config.json'), config); flush(at(state(r), 'config.json'));
    const s = fs.statSync(at(r, 'atlas'));
    save(state(r), 'baseline.json', { root: [s.dev, s.ino], policy: hash(config), tree });
    const remote = (request) => { assert.equal(submit({ id: randomUUID(), ...request }).kind, 'accepted'); repair(hubDir); };
    const hubPull = (now) => ok(python('pull', r, { tree: hubState().tree, objects: at(hubDir, 'objects'), now }));
    // Narrow file journal for a.md (remote edit), whole-owner journal for Gamma (remote folder create holds unchanged g.md).
    const fa = fs.openSync(at(r, 'atlas/Alpha/a.md'), 'r+'), fg = fs.openSync(at(r, 'atlas/Gamma/g.md'), 'r+');
    try {
      remote({ op: 'edit', entry: 'a', expected: 0, hash: store(hubDir, 'alpha-remote') });
      remote({ op: 'create', entry: 'fresh', parent: 'gamma', name: 'Fresh', kind: 'dir', hash: null, to: location(hubState().tree, 'gamma') });
      assert.deepEqual(hubPull(100), { 'Alpha/a.md': 'completed', gamma: 'completed' });
      for (const [fd, body] of [[fa, 'late-a'], [fg, 'late-g']]) { fs.ftruncateSync(fd, 0); fs.writeSync(fd, body, 0); fs.fsyncSync(fd); }
      assert.deepEqual(statuses(retire(r, 105)), ['captured', 'captured'], 'captured locally before any hub contact');
      const frozen = requests(r);
      assert.deepEqual(frozen.map((q) => q.operations[0]).sort((x, y) => x.entry.localeCompare(y.entry)),
        [{ op: 'edit', entry: 'a', expected: 0, hash: hash('late-a') }, { op: 'edit', entry: 'g', expected: 0, hash: hash('late-g') }]);
      killed(retireChild(r, 115, 10, 'leaf-unlinked'));
      const partial = handoff(r, hubDir, '', 115);
      // The surviving held original still differs from its install-time bytes ('captured' again, same request id).
      assert(Object.values(partial).every((v) => ['unchanged', 'captured'].includes(v)), JSON.stringify(partial));
      assert.deepEqual(requests(r), frozen, 'partial retirement neither loses nor duplicates frozen requests');
      const outcomes = Object.fromEntries(frozen.map((q) => [q.operations[0].entry,
        load(at(state(r), 'held-outcomes'), `${q.id.replaceAll(':', '_')}.json`)]));
      assert.equal(outcomes.a.reason, 'stale-content', 'captured pre-install edit of a changed entry is a real hub conflict');
      assert.equal(outcomes.g.kind, 'accepted', 'unchanged-descendant capture is still current');
      assert.equal(fs.readFileSync(at(hubDir, 'atlas/Gamma/g.md'), 'utf8'), 'late-g');
      assert.equal(baseline(r).g.hash, hash('gamma'), 'acceptance is not replica delivery');
      assert.deepEqual(statuses(retire(r, 115)), ['retired', 'retired']);
      assert(frozen.every((q) => exists(r, `state/captures/${q.operations[0].hash}`)));
      const before = counts();
      handoff(r, hubDir, '', 116);
      assert.equal(counts(), before, 'no resubmission after retirement');
      assert.deepEqual(requests(r), frozen);
      assert(frozen.every((q) => receipt(q).kind === outcomes[q.operations[0].entry].kind));
      assert.deepEqual(hubPull(200), { 'Gamma/g.md': 'completed' });
      assert.equal(read(r, 'atlas/Gamma/g.md'), 'late-g');
      assert.equal(read(r, 'atlas/Alpha/a.md'), 'alpha-remote');
      console.log('PASS db: captures frozen before retirement are admitted during partial and after full retirement with exact original preconditions; conflict and acceptance stay separate from delivery');
    } finally { fs.closeSync(fa); fs.closeSync(fg); }
    return 0;
  } finally {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
  }
}

const main = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (main) {
  let code = 1;
  try {
    code = { '--workload': workload, '--db': database }[process.argv[2]]?.() ?? suite();
  } finally {
    for (const r of fixtures) fs.rmSync(r, { recursive: true, force: true });
    for (const r of fixtures) assert(!fs.existsSync(r));
  }
  process.exitCode = code;
}
