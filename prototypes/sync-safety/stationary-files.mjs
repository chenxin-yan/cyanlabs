// THROWAWAY: database-free checks of the stationary-file incoming path in incoming-journal.py, plus real scans from
// scan-incoming.mjs. Synthetic hub snapshots/objects only; tiny ASCII fixtures, one serialized worker, SIGKILL only.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { hash, store } from './hub-commit.mjs';
import { save, load } from './scan-fallback.mjs';
import { python } from './incoming-journal.mjs';
import { freeze } from './scan-incoming.mjs';

const at = path.join;
const fixtures = [];
let groups = 0;
const pass = (message) => { groups++; console.log(`PASS ${message}`); };
const state = (r) => at(r, 'state');
const hub = (r) => at(r, 'hub');
const read = (r, rel) => fs.readFileSync(at(r, rel), 'utf8');
const exists = (r, rel) => fs.existsSync(at(r, rel));
const ino = (r, rel) => fs.lstatSync(at(r, 'atlas', rel)).ino;
const baseline = (r) => load(state(r), 'baseline.json').tree;
const journals = (r) => fs.readdirSync(at(state(r), 'ops')).filter((n) => exists(r, `state/ops/${n}/journal.json`))
  .map((n) => load(at(state(r), 'ops', n), 'journal.json'));
const held = (r, rel) => at(state(r), 'ops', journals(r).find((j) => j.path === rel).id, 'held');
const boxes = (r) => fs.readdirSync(at(state(r), 'outbox')).filter((n) => n.endsWith('.json')).sort()
  .map((n) => load(at(state(r), 'outbox'), n));
function fixture() {
  const r = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-stationary-'));
  fixtures.push(r);
  for (const d of ['hub/objects', 'atlas', 'state/ops', 'state/objects', 'state/captures', 'state/held-requests',
    'state/held-outcomes', 'state/outbox', 'state/outcomes', 'state/sent']) fs.mkdirSync(at(r, d), { recursive: true });
  const entry = (parent, name, kind, body) => ({ parent, name, kind, content: 0, place: 0,
    hash: body === undefined ? null : store(hub(r), body), deleted: false });
  const tree = { root: entry(null, '', 'dir'), alpha: entry('root', 'Alpha', 'dir'), a: entry('alpha', 'a.md', 'file', 'alpha-a'),
    sub: entry('alpha', 'Sub', 'dir'), deep: entry('sub', 'deep.md', 'file', 'deep'), beta: entry('root', 'Beta', 'dir'),
    b: entry('beta', 'b.md', 'file', 'beta-b'), gamma: entry('root', 'Gamma', 'dir'), g: entry('gamma', 'g.md', 'file', 'gamma'),
    top: entry('root', 'top.md', 'file', 'top') };
  for (const rel of ['Alpha/Sub', 'Beta', 'Gamma']) fs.mkdirSync(at(r, 'atlas', rel), { recursive: true });
  for (const [rel, body] of [['Alpha/a.md', 'alpha-a'], ['Alpha/Sub/deep.md', 'deep'], ['Beta/b.md', 'beta-b'],
    ['Gamma/g.md', 'gamma'], ['top.md', 'top']]) fs.writeFileSync(at(r, 'atlas', rel), body);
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
const child = (r, tree, fault = '') => python('pull', r, { tree, objects: at(hub(r), 'objects') }, fault);
const pull = (r, tree, fault = '') => { const c = child(r, tree, fault); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
const crash = (r, tree, fault) => { const c = child(r, tree, fault); assert.equal(c.signal, 'SIGKILL', c.stderr + c.stdout); };
const collect = (r) => { const c = python('collect', r); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
function queue(r, id, changes, { outcome, structure = [] } = {}) {
  // Harness-built edit-only outbox record in the shared format; scan-incoming.mjs freeze builds real ones.
  const tree = baseline(r), ids = Object.keys(changes), before = {}, after = {};
  for (const [entry, [rel, body]] of Object.entries(changes)) {
    fs.writeFileSync(at(r, 'atlas', rel), body);
    before[entry] = tree[entry];
    after[entry] = { ...tree[entry], content: tree[entry].content + 1, hash: store(state(r), body) };
  }
  const operations = ids.map((entry) => ({ op: 'edit', entry, expected: tree[entry].content, hash: after[entry].hash }));
  const owners = [...new Set(Object.values(changes).map(([rel]) => rel.split('/')[0].toLowerCase()))];
  save(at(state(r), 'outbox'), `${id}.json`, { request: { id, operations }, owners, before, after, structure, seen: [] });
  if (outcome) save(at(state(r), 'outcomes'), `${id}.json`, outcome);
}

try {
  {
    const r = fixture(), tree = baseline(r);
    fs.mkdirSync(at(r, 'atlas/Alpha/.git')); fs.writeFileSync(at(r, 'atlas/Alpha/.git/config'), 'local git');
    fs.symlinkSync(state(r), at(r, 'atlas/Gamma/link'));
    const kept = Object.fromEntries(['Alpha', 'Alpha/Sub', 'Alpha/a.md', 'Alpha/.git', 'Alpha/.git/config', 'Gamma', 'Gamma/link']
      .map((rel) => [rel, ino(r, rel)]));
    const original = ino(r, 'Alpha/Sub/deep.md');
    const binary = Buffer.from([0, 255, 1, 10]);
    const next = edit(r, tree, { deep: binary, top: '', g: 'gamma-2' });
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'completed', 'Gamma/g.md': 'completed', 'top.md': 'completed' });
    assert.deepEqual(fs.readFileSync(at(r, 'atlas/Alpha/Sub/deep.md')), binary);
    assert.equal(read(r, 'atlas/top.md'), '');
    assert.equal(read(r, 'atlas/Gamma/g.md'), 'gamma-2');
    for (const [rel, before] of Object.entries(kept)) assert.equal(ino(r, rel), before, `${rel} must keep its inode`);
    assert.equal(read(r, 'atlas/Alpha/.git/config'), 'local git');
    assert(fs.lstatSync(at(r, 'atlas/Gamma/link')).isSymbolicLink(), 'untouched unsupported sibling is neither followed nor removed');
    assert.equal(fs.statSync(at(held(r, 'Alpha/Sub/deep.md'), 'deep.md')).ino, original, 'the actual original inode is retained');
    assert.equal(read(held(r, 'Alpha/Sub/deep.md'), 'deep.md'), 'deep');
    assert.deepEqual(baseline(r), next);
    assert.deepEqual(journals(r).map((j) => [j.path, j.phase, j.keys]).sort(),
      [['Alpha/Sub/deep.md', 'complete', ['alpha']], ['Gamma/g.md', 'complete', ['gamma']], ['top.md', 'complete', ['top.md']]]);
    assert.deepEqual(pull(r, next), {});
    assert.equal(journals(r).length, 3);
    pass('nested binary, empty top-level and sibling-of-symlink updates replace only their files; ancestors, siblings and .git keep inodes');
  }
  {
    const r = fixture(), tree = baseline(r);
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'local-a');
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/new.md'), 'untracked');
    fs.unlinkSync(at(r, 'atlas/Gamma/g.md'));
    const next = edit(r, tree, { a: 'remote-a', deep: 'deep-2', g: 'gamma-2' });
    assert.deepEqual(pull(r, next), { 'Alpha/a.md': 'pending-local', 'Alpha/Sub/deep.md': 'completed', 'Gamma/g.md': 'pending-local' });
    assert.deepEqual([read(r, 'atlas/Alpha/a.md'), read(r, 'atlas/Alpha/Sub/deep.md'), read(r, 'atlas/Alpha/Sub/new.md')],
      ['local-a', 'deep-2', 'untracked']);
    assert(!exists(r, 'atlas/Gamma/g.md'), 'a missing target is not recreated as if unchanged');
    assert.deepEqual([baseline(r).a, baseline(r).g, baseline(r).deep], [tree.a, tree.g, next.deep]);
    assert.deepEqual(journals(r).map((j) => j.path), ['Alpha/Sub/deep.md']);
    pass('dirty and missing targets stop themselves before a journal; a healthy sibling beside dirty/untracked files installs');
  }
  for (const kind of ['unknown', 'conflict', 'accepted']) {
    const r = fixture(), tree = baseline(r);
    const outcome = { unknown: undefined, conflict: { kind: 'conflict', reason: 'stale-content' },
      accepted: { kind: 'accepted', generation: 11 } }[kind];
    queue(r, 'q', { a: ['Alpha/a.md', 'local-a'] }, { outcome });
    const box = boxes(r)[0];
    const next = edit(r, tree, { a: 'remote-a', deep: 'deep-2' });
    assert.deepEqual(pull(r, next), { 'Alpha/a.md': 'fenced', 'Alpha/Sub/deep.md': 'completed' });
    assert.equal(read(r, 'atlas/Alpha/a.md'), 'local-a');
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep-2');
    assert.deepEqual(boxes(r), [box]);
    assert.equal(exists(r, 'state/outcomes/q.json'), outcome !== undefined);
    assert.deepEqual(baseline(r).a, tree.a, 'a known receipt does not release or settle captured work');
    pass(`${kind} edit-only request protects its target; an independent sibling in the same owner installs`);
  }
  {
    const r = fixture(), tree = baseline(r);
    queue(r, 'multi', { a: ['Alpha/a.md', 'local-a'], b: ['Beta/b.md', 'local-b'] }, { outcome: { kind: 'conflict', reason: 'stale-content' } });
    const next = edit(r, tree, { a: 'remote-a', b: 'remote-b', deep: 'deep-2', g: 'gamma-2' });
    assert.deepEqual(pull(r, next), { 'Alpha/a.md': 'fenced', 'Alpha/Sub/deep.md': 'completed', 'Beta/b.md': 'fenced', 'Gamma/g.md': 'completed' });
    assert.deepEqual([read(r, 'atlas/Alpha/a.md'), read(r, 'atlas/Beta/b.md')], ['local-a', 'local-b']);
    assert.deepEqual([baseline(r).a, baseline(r).b], [tree.a, tree.b]);
    pass('multi-entry edit request protects every explicit target across owners while other files progress');
  }
  {
    const r = fixture(), tree = baseline(r);
    queue(r, 'structural', { a: ['Alpha/a.md', 'local-a'] }, { structure: ['create:Alpha/x.md:file'] });
    queue(r, 'edits', { b: ['Beta/b.md', 'local-b'] });
    const next = edit(r, tree, { deep: 'deep-2', g: 'gamma-2' });
    next.fresh = { parent: 'beta', name: 'fresh.md', kind: 'file', content: 0, place: 0, hash: store(hub(r), 'fresh'), deleted: false };
    const beta = ino(r, 'Beta');
    assert.deepEqual(pull(r, next), { alpha: 'fenced', beta: 'fenced', 'Gamma/g.md': 'completed' });
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep');
    assert(!exists(r, 'atlas/Beta/fresh.md'));
    assert.equal(ino(r, 'Beta'), beta);
    pass('a structural queued request fences its full owner; an edit-only request still fences whole-owner incoming structure');
  }
  for (const fault of ['staged', 'planned', 'held-one', 'held', 'published-one', 'published', 'baseline', 'complete']) {
    const r = fixture(), tree = baseline(r);
    const sub = ino(r, 'Alpha/Sub'), sibling = ino(r, 'Alpha/a.md'), original = ino(r, 'Alpha/Sub/deep.md');
    const next = edit(r, tree, { deep: 'deep-2' });
    crash(r, next, fault);
    assert.deepEqual(baseline(r).deep, ['baseline', 'complete'].includes(fault) ? next.deep : tree.deep);
    assert.deepEqual(pull(r, next), fault === 'complete' ? {} : { 'Alpha/Sub/deep.md': 'completed' });
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep-2');
    assert.deepEqual([ino(r, 'Alpha/Sub'), ino(r, 'Alpha/a.md')], [sub, sibling]);
    assert.equal(fs.statSync(at(held(r, 'Alpha/Sub/deep.md'), 'deep.md')).ino, original);
    assert.deepEqual(baseline(r), next);
    assert.deepEqual(journals(r).map((j) => j.phase), ['complete']);
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'later-local');
    assert.deepEqual(pull(r, next), {});
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'later-local');
    fs.unlinkSync(at(r, 'atlas/Alpha/Sub/deep.md')); fs.writeFileSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'recreated');
    assert.deepEqual(pull(r, next), {});
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'recreated');
    pass(`${fault}: fresh-process SIGKILL recovery finishes one file journal; replay leaves a newer save and recreated target alone`);
  }
  for (const how of ['dirty-before-hold', 'dirty-after-planned']) {
    // The injected fault dirties every file journal's target in that run, so its variant carries one file.
    const r = fixture(), tree = baseline(r), next = edit(r, tree, how === 'dirty-before-hold' ? { deep: 'deep-2' } : { deep: 'deep-2', b: 'beta-2' });
    if (how === 'dirty-before-hold') assert.deepEqual(pull(r, next, how), { 'Alpha/Sub/deep.md': 'changed-tree' });
    else {
      crash(r, next, 'planned');
      fs.writeFileSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'deep!');
      assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'changed-tree', 'Beta/b.md': 'completed' });
    }
    assert.equal(journals(r).find((j) => j.path === 'Alpha/Sub/deep.md').phase, 'cancelled');
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep!');
    assert.deepEqual(fs.readdirSync(held(r, 'Alpha/Sub/deep.md')), []);
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'pending-local' });
    assert.equal(journals(r).length, how === 'dirty-before-hold' ? 1 : 2, 'the dirty target stops before any new journal');
    assert.deepEqual([baseline(r).deep, baseline(r).b], [tree.deep, next.b]);
    pass(`${how}: target change before displacement durably cancels the plan; nothing moves${how === 'dirty-after-planned' ? ' and a sibling owner advances' : ''}`);
  }
  {
    const r = fixture(), tree = baseline(r), next = edit(r, tree, { deep: 'deep-2' });
    assert.deepEqual(pull(r, next, 'occupy-at-publish'), { 'Alpha/Sub/deep.md': 'occupied' });
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'occupant');
    assert.equal(read(held(r, 'Alpha/Sub/deep.md'), 'deep.md'), 'deep');
    assert.equal(journals(r)[0].phase, 'held');
    assert.deepEqual(baseline(r).deep, tree.deep);
    fs.unlinkSync(at(r, 'atlas/Alpha/Sub/deep.md'));
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/DEEP.md'), 'alias');
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'occupied' });
    assert.equal(read(r, 'atlas/Alpha/Sub/DEEP.md'), 'alias');
    assert.deepEqual(baseline(r).deep, tree.deep);
    fs.unlinkSync(at(r, 'atlas/Alpha/Sub/DEEP.md'));
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'completed' });
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep-2');
    pass('late occupant is refused by native exclusive rename and a case-fold alias stops publication; the pinned journal resumes once clear');
  }
  {
    const r = fixture(), tree = baseline(r), next = edit(r, tree, { deep: 'deep-2' });
    crash(r, next, 'planned');
    fs.renameSync(at(r, 'atlas/Alpha/Sub'), at(r, 'atlas/Alpha/Old'));
    fs.mkdirSync(at(r, 'atlas/Alpha/Sub')); fs.writeFileSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'deep');
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'ancestor-review' });
    assert.equal(journals(r)[0].phase, 'cancelled');
    assert.deepEqual([read(r, 'atlas/Alpha/Sub/deep.md'), read(r, 'atlas/Alpha/Old/deep.md')], ['deep', 'deep']);
    assert.deepEqual(baseline(r).deep, tree.deep);
    pass('ancestor replaced before displacement: identity pin cancels the plan; replacement and original are both untouched');
  }
  for (const fault of ['held', 'published-one']) {
    const r = fixture(), tree = baseline(r), next = edit(r, tree, { deep: 'deep-2' });
    crash(r, next, fault);
    fs.renameSync(at(r, 'atlas/Alpha/Sub'), at(r, 'atlas/Alpha/Moved'));
    fs.mkdirSync(at(r, 'atlas/Alpha/Sub'));
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'ancestor-review' });
    assert.deepEqual(fs.readdirSync(at(r, 'atlas/Alpha/Sub')), [], 'nothing is published into the replacement');
    assert.equal(journals(r)[0].phase, 'held');
    assert.equal(read(held(r, 'Alpha/Sub/deep.md'), 'deep.md'), 'deep');
    assert.deepEqual(baseline(r).deep, tree.deep, 'not marked delivered');
    fs.rmdirSync(at(r, 'atlas/Alpha/Sub'));
    fs.renameSync(at(r, 'atlas/Alpha/Moved'), at(r, 'atlas/Alpha/Sub'));
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'completed' });
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep-2');
    assert.deepEqual(baseline(r), next);
    pass(`${fault}: ancestor replaced after displacement stops without publishing or acknowledging; restoring the pinned ancestor resumes`);
  }
  for (const alias of ['ALPHA', 'Alpha/SUB']) {
    for (const phase of ['before-plan', 'held']) {
      const r = fixture(), tree = baseline(r), next = edit(r, tree, { deep: 'deep-2' });
      if (phase === 'held') crash(r, next, phase);
      fs.mkdirSync(at(r, 'atlas', alias));
      fs.writeFileSync(at(r, 'atlas', alias, 'sentinel'), 'keep');
      assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'ancestor-review' });
      assert.deepEqual(baseline(r), tree, 'an observed ancestor collision must not acknowledge delivery');
      assert.equal(read(r, `atlas/${alias}/sentinel`), 'keep');
      if (phase === 'before-plan') {
        assert.equal(journals(r).length, 0);
        assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep');
      } else {
        assert.equal(journals(r)[0].phase, 'held');
        assert(!exists(r, 'atlas/Alpha/Sub/deep.md'));
        assert.equal(read(held(r, 'Alpha/Sub/deep.md'), 'deep.md'), 'deep');
      }
      fs.rmSync(at(r, 'atlas', alias), { recursive: true });
      assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'completed' });
      assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep-2');
      pass(`${alias} ${phase}: coexisting ancestor aliases stop without displacement or delivery; clearing the alias permits recovery`);
    }
  }
  for (const problem of ['symlink-ancestor', 'case-ancestor', 'symlink-target', 'alias-target', 'corrupt', 'root', 'config', 'baseline']) {
    const r = fixture(), tree = baseline(r), next = edit(r, tree, { deep: 'deep-2' });
    if (problem === 'symlink-ancestor') {
      fs.renameSync(at(r, 'atlas/Alpha/Sub'), at(r, 'outside')); fs.symlinkSync(at(r, 'outside'), at(r, 'atlas/Alpha/Sub'));
    }
    if (problem === 'case-ancestor') fs.renameSync(at(r, 'atlas/Alpha/Sub'), at(r, 'atlas/Alpha/sub'));
    if (problem === 'symlink-target') {
      fs.renameSync(at(r, 'atlas/Alpha/Sub/deep.md'), at(r, 'outside.md')); fs.symlinkSync(at(r, 'outside.md'), at(r, 'atlas/Alpha/Sub/deep.md'));
    }
    if (problem === 'alias-target') fs.writeFileSync(at(r, 'atlas/Alpha/Sub/DEEP.md'), 'alias');
    if (problem === 'corrupt') fs.writeFileSync(at(hub(r), `objects/${hash('deep-2')}`), 'damaged');
    if (problem === 'root') { fs.renameSync(at(r, 'atlas'), at(r, 'displaced')); fs.mkdirSync(at(r, 'atlas')); }
    if (problem === 'config') fs.writeFileSync(at(state(r), 'config.json'), '{"threshold":20}');
    const saved = load(state(r), 'baseline.json');
    if (problem === 'baseline') fs.unlinkSync(at(state(r), 'baseline.json'));
    const expected = { 'symlink-ancestor': 'ancestor-review', 'case-ancestor': 'ancestor-review', 'symlink-target': 'unsupported-kind',
      'alias-target': 'pending-local', corrupt: 'incoming-hash-review' }[problem];
    assert.deepEqual(pull(r, next), expected ? { 'Alpha/Sub/deep.md': expected } : { '*': `${problem}-review` });
    assert.equal(journals(r).length, 0);
    assert.equal(read(r, { root: 'displaced/Alpha/Sub/deep.md', 'symlink-ancestor': 'outside/deep.md',
      'case-ancestor': 'atlas/Alpha/sub/deep.md', 'symlink-target': 'outside.md' }[problem] ?? 'atlas/Alpha/Sub/deep.md'), 'deep');
    if (problem !== 'baseline') assert.deepEqual(load(state(r), 'baseline.json'), saved, 'no false metadata acknowledgement');
    pass(`${problem}: stationary delivery halts before a journal or displacement`);
  }
  {
    const r = fixture(), tree = baseline(r), next = edit(r, tree, { deep: 'deep-2' });
    const fd = fs.openSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'r+');
    try {
      assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'completed' });
      fs.ftruncateSync(fd, 0); fs.writeSync(fd, 'late', 0, 'utf8'); fs.fsyncSync(fd);
      assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep-2');
      const id = journals(r)[0].id;
      assert.deepEqual(collect(r), { [id]: 'captured' });
      const requests = fs.readdirSync(at(state(r), 'held-requests')).map((n) => load(at(state(r), 'held-requests'), n));
      assert.deepEqual(requests.map((q) => q.operations), [[{ op: 'edit', entry: 'deep', expected: 0, hash: hash('late') }]]);
      assert.equal(read(r, `state/captures/${hash('late')}`), 'late');
      assert.deepEqual(collect(r), { [id]: 'captured' });
      assert.equal(fs.readdirSync(at(state(r), 'held-requests')).length, 1, 'stable capture identity');
      fs.writeSync(fd, 'later', 0, 'utf8'); fs.fsyncSync(fd);
      fs.writeFileSync(at(state(r), `captures/${hash('later')}`), 'damaged');
      assert.deepEqual(collect(r), { [id]: 'capture-corrupt-review' });
      assert.equal(read(r, `state/captures/${hash('later')}`), 'damaged');
      assert.equal(fs.readdirSync(at(state(r), 'held-requests')).length, 1);
      pass('late write through a held descriptor is captured at the pre-install version; a damaged capture object stops without a request');
    } finally { fs.closeSync(fd); }
  }
  {
    const r = fixture(), tree = baseline(r), next = edit(r, tree, { deep: 'deep-2' });
    const fd = fs.openSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'r+');
    try {
      crash(r, next, 'held');
      fs.writeSync(fd, 'L', 0, 'utf8'); fs.fsyncSync(fd);
      assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'changed-held-review' });
      assert.equal(read(held(r, 'Alpha/Sub/deep.md'), 'deep.md'), 'Leep');
      assert(!exists(r, 'atlas/Alpha/Sub/deep.md'), 'pinned target absence is the admitted visibility gap');
      assert.equal(read(r, 'atlas/Alpha/a.md'), 'alpha-a');
      assert.deepEqual(baseline(r).deep, tree.deep);
      pass('held original changed before publication pins the file journal and its bytes instead of publishing over them');
    } finally { fs.closeSync(fd); }
  }
  {
    const r = fixture(), tree = baseline(r);
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'local-a');
    const [id] = freeze(r).frozen, [box] = boxes(r);
    save(at(state(r), 'outcomes'), `${id}.json`, { kind: 'conflict', reason: 'stale-content' });
    const first = edit(r, tree, { b: 'beta-2' });
    crash(r, first, 'held');
    assert(!exists(r, 'atlas/Beta/b.md'));
    assert.deepEqual(freeze(r), { frozen: [], stopped: { beta: 'journal-reserved' } });
    const second = edit(r, first, { deep: 'deep-2' });
    assert.deepEqual(pull(r, second), { 'Alpha/Sub/deep.md': 'completed', 'Beta/b.md': 'completed' });
    assert.deepEqual(freeze(r), { frozen: [], stopped: {} }, 'sibling delivery does not make unchanged conflicted work look new');
    assert.deepEqual(boxes(r), [box]);
    fs.writeFileSync(at(r, 'atlas/Beta/b.md'), 'after-pull');
    const [later] = freeze(r).frozen;
    assert.deepEqual(boxes(r).find((q) => q.request.id === later).request.operations,
      [{ op: 'edit', entry: 'b', expected: 1, hash: hash('after-pull') }]);
    assert(boxes(r).every((q) => q.request.operations.every((o) => o.op === 'edit')), 'no false deletion');
    assert(boxes(r).some((q) => JSON.stringify(q) === JSON.stringify(box)));
    assert.equal(read(r, 'atlas/Alpha/a.md'), 'local-a');
    pass('real scan during an unfinished file journal reserves its owner without inferring deletion; after resume the next edit is captured normally');
  }
  {
    const r = fixture(), tree = baseline(r);
    const next = edit(r, tree, { deep: 'deep-2', g: 'gamma-2' });
    next.fresh = { parent: 'alpha', name: 'fresh.md', kind: 'file', content: 0, place: 0, hash: store(hub(r), 'fresh'), deleted: false };
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'local-a');
    assert.deepEqual(pull(r, next), { alpha: 'pending-local', 'Gamma/g.md': 'completed' });
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep', 'a mixed structural component is never split into a file install');
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'alpha-a');
    const alpha = ino(r, 'Alpha');
    assert.deepEqual(pull(r, next), { alpha: 'completed' });
    assert.notEqual(ino(r, 'Alpha'), alpha, 'structural components keep conservative whole-owner replacement');
    assert.deepEqual([read(r, 'atlas/Alpha/Sub/deep.md'), read(r, 'atlas/Alpha/fresh.md')], ['deep-2', 'fresh']);
    const current = baseline(r);
    const moved = edit(r, { ...current, sub: { ...current.sub, parent: 'beta', place: 1 } }, { b: 'beta-2', deep: 'deep-3' });
    assert.deepEqual(pull(r, moved), { 'alpha,beta': 'completed' });
    assert.deepEqual([read(r, 'atlas/Beta/Sub/deep.md'), read(r, 'atlas/Beta/b.md')], ['deep-3', 'beta-2']);
    assert(!exists(r, 'atlas/Alpha/Sub'));
    assert.deepEqual(baseline(r), moved);
    pass('structural sibling/ancestor changes route whole components through the whole-owner journal, never a partial file install');
  }
  {
    const r = fixture(), tree = baseline(r), next = edit(r, tree, { deep: 'deep-2' });
    assert.deepEqual(pull(r, next, 'occupy-at-publish'), { 'Alpha/Sub/deep.md': 'occupied' });
    const later = edit(r, tree, { deep: 'deep-2', g: 'gamma-2' });
    later.fresh = { parent: 'alpha', name: 'fresh.md', kind: 'file', content: 0, place: 0, hash: store(hub(r), 'fresh'), deleted: false };
    assert.deepEqual(pull(r, later), { 'Alpha/Sub/deep.md': 'occupied', alpha: 'fenced', 'Gamma/g.md': 'completed' });
    assert(!exists(r, 'atlas/Alpha/fresh.md'));
    assert.equal(read(held(r, 'Alpha/Sub/deep.md'), 'deep.md'), 'deep');
    pass('an unfinished file journal fences structural incoming work in its owner; an unrelated owner still progresses');
  }
  console.log(`PASS ${groups} database-free stationary-file groups; synthetic hub, SIGKILL only, no Postgres, Mac, Unicode or power-loss proof`);
} finally {
  for (const r of fixtures) fs.rmSync(r, { recursive: true, force: true });
}
