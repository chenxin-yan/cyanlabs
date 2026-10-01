// THROWAWAY: database-free incoming regular-file deletion checks; synthetic hub, serialized worker, SIGKILL only.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hash, store } from './hub-commit.mjs';
import { save, load } from './scan-fallback.mjs';
import { decide, subtree } from './directory-safety.mjs';
import { python } from './incoming-journal.mjs';
import { freeze } from './scan-incoming.mjs';

const at = path.join, fixtures = [];
let groups = 0;
const pass = (s) => { groups++; console.log(`PASS ${s}`); };
const state = (r) => at(r, 'state');
const hub = (r) => at(r, 'hub');
const baseline = (r) => load(state(r), 'baseline.json').tree;
const exists = (r, rel) => fs.existsSync(at(r, rel));
const read = (r, rel) => fs.readFileSync(at(r, rel), 'utf8');
const ino = (r, rel) => fs.lstatSync(at(r, 'atlas', rel)).ino;
const inodes = (r, rels) => rels.map((rel) => ino(r, rel));
const journals = (r) => fs.readdirSync(at(state(r), 'ops')).filter((n) => exists(r, `state/ops/${n}/journal.json`))
  .map((n) => load(at(state(r), 'ops', n), 'journal.json'));
const held = (r, rel) => at(state(r), 'ops', journals(r).find((j) => j.path === rel).id, 'held', rel.split('/').at(-1));
const boxes = (r) => fs.readdirSync(at(state(r), 'outbox')).filter((n) => n.endsWith('.json')).sort()
  .map((n) => load(at(state(r), 'outbox'), n));
const requests = (r) => fs.readdirSync(at(state(r), 'held-requests')).map((n) => load(at(state(r), 'held-requests'), n));
const DEEP = 'Alpha/Sub/deep.md';
const kept = ['Alpha', 'Alpha/Sub', 'Alpha/a.md'];
function fixture() {
  const r = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-delete-'));
  fixtures.push(r);
  for (const d of ['hub/objects', 'atlas/Alpha/Sub', 'atlas/Beta', 'state/ops', 'state/objects', 'state/captures',
    'state/held-requests', 'state/held-outcomes', 'state/outbox', 'state/outcomes', 'state/sent']) fs.mkdirSync(at(r, d), { recursive: true });
  const entry = (parent, name, kind, body) => ({ parent, name, kind, content: 0, place: 0,
    hash: body === undefined ? null : store(hub(r), body), deleted: false });
  const binary = Buffer.from([0, 255, 3, 10]);
  const tree = { root: entry(null, '', 'dir'), alpha: entry('root', 'Alpha', 'dir'), sub: entry('alpha', 'Sub', 'dir'),
    a: entry('alpha', 'a.md', 'file', 'alpha-a'), deep: entry('sub', 'deep.md', 'file', 'deep'),
    beta: entry('root', 'Beta', 'dir'), b: entry('beta', 'b.md', 'file', 'beta-b'), bin: entry('beta', 'bin.dat', 'file', binary),
    empty: entry('beta', 'empty', 'file', ''), top: entry('root', 'top.md', 'file', 'top') };
  for (const [rel, body] of [['Alpha/a.md', 'alpha-a'], [DEEP, 'deep'], ['Beta/b.md', 'beta-b'], ['Beta/bin.dat', binary],
    ['Beta/empty', ''], ['top.md', 'top']]) fs.writeFileSync(at(r, 'atlas', rel), body);
  const config = JSON.stringify({ threshold: 10 });
  fs.writeFileSync(at(state(r), 'config.json'), config);
  const s = fs.statSync(at(r, 'atlas'));
  save(state(r), 'baseline.json', { root: [s.dev, s.ino], policy: hash(config), generation: 10, tree });
  return r;
}
// The exact hub tombstone from the explicit-ID metadata helper: same record, deleted, placement advanced by one.
const remove = (tree, ...ids) => ids.reduce((t, id) => {
  const decision = decide(t, { op: 'delete', entry: id, expected: subtree(t, id) });
  assert(decision.tree, decision.reason);
  return decision.tree;
}, tree);
function create(r, tree, id, parent, name, body) {
  return { ...tree, [id]: { parent, name, kind: 'file', content: 0, place: 0, hash: store(hub(r), body), deleted: false } };
}
function edit(r, tree, id, body) {
  return { ...tree, [id]: { ...tree[id], content: tree[id].content + 1, hash: store(hub(r), body) } };
}
const child = (r, tree, fault = '') => python('pull', r, { tree, objects: at(hub(r), 'objects') }, fault);
const pull = (r, tree, fault = '') => { const c = child(r, tree, fault); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
const crash = (r, tree, fault) => { const c = child(r, tree, fault); assert.equal(c.signal, 'SIGKILL', c.stderr + c.stdout); };
const collect = (r) => { const c = python('collect', r); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
const idle = { frozen: [], stopped: {} };

try {
  {
    const r = fixture(), tree = baseline(r), before = inodes(r, kept), original = ino(r, DEEP);
    const next = remove(tree, 'deep');
    assert.deepEqual(next.deep, { ...tree.deep, deleted: true, place: 1 });
    assert.deepEqual(pull(r, next), { [DEEP]: 'completed' });
    assert.deepEqual(inodes(r, kept), before, 'deletion must not replace its ancestors or siblings');
    assert(!exists(r, `atlas/${DEEP}`));
    assert.equal(fs.lstatSync(held(r, DEEP)).ino, original, 'the actual original inode is retained');
    assert.equal(fs.readFileSync(held(r, DEEP), 'utf8'), 'deep');
    assert.deepEqual(baseline(r), next);
    assert.equal(load(state(r), 'baseline.json').generation, 10, 'delivery does not advance global coverage');
    const [j] = journals(r);
    assert.deepEqual([j.file, j.path, j.phase, j.keys, j.new, j.new_roots, j.old_roots],
      ['deep', DEEP, 'complete', ['alpha'], {}, [], ['deep.md']]);
    assert.deepEqual([j.before, j.after], [{ deep: tree.deep }, { deep: next.deep }]);
    assert.deepEqual(Object.keys(j.pins), ['Alpha', 'Alpha/Sub']);
    assert.deepEqual(j.ancestors, { sub: tree.sub, alpha: tree.alpha, root: tree.root });
    assert.equal(j.old['deep.md'][1][1], original);
    assert.deepEqual(fs.readdirSync(at(state(r), 'ops', j.id, 'staged')), [], 'no fabricated replacement bytes');
    assert.deepEqual(pull(r, next), {});
    assert.deepEqual(collect(r), { [j.id]: 'unchanged' });
    assert.deepEqual(requests(r), []);
    pass('nested deletion removes only its name, retains the actual original inode; ancestors and sibling keep inodes');
  }
  {
    const r = fixture(), tree = baseline(r);
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'dirty');
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/untracked'), 'untracked');
    fs.mkdirSync(at(r, 'atlas/Beta/.git')); fs.writeFileSync(at(r, 'atlas/Beta/.git/config'), 'git');
    fs.symlinkSync(state(r), at(r, 'atlas/Beta/link'));
    const rels = [...kept, 'Alpha/Sub/untracked', 'Beta', 'Beta/.git', 'Beta/.git/config', 'Beta/link'];
    const before = inodes(r, rels), gone = [DEEP, 'Beta/bin.dat', 'Beta/empty', 'top.md'], originals = inodes(r, gone);
    let next = remove(tree, 'deep', 'bin', 'empty', 'top');
    next = create(r, edit(r, next, 'b', 'beta-2'), 'fresh', 'sub', 'new.md', 'incoming');
    assert.deepEqual(pull(r, next), { [DEEP]: 'completed', 'Alpha/Sub/new.md': 'completed', 'Beta/b.md': 'completed',
      'Beta/bin.dat': 'completed', 'Beta/empty': 'completed', 'top.md': 'completed' });
    assert.deepEqual(inodes(r, rels), before);
    assert(gone.every((rel) => !exists(r, `atlas/${rel}`)));
    assert.deepEqual(gone.map((rel) => fs.lstatSync(held(r, rel)).ino), originals);
    assert.deepEqual(gone.map((rel) => fs.readFileSync(held(r, rel)).toString('base64')),
      ['deep', Buffer.from([0, 255, 3, 10]), '', 'top'].map((b) => Buffer.from(b).toString('base64')));
    assert.deepEqual(journals(r).find((j) => j.path === 'top.md').pins, {});
    assert.deepEqual([read(r, 'atlas/Alpha/a.md'), read(r, 'atlas/Beta/b.md'), read(r, 'atlas/Alpha/Sub/new.md')], ['dirty', 'beta-2', 'incoming']);
    assert.equal(read(r, 'atlas/Beta/.git/config'), 'git');
    assert(fs.lstatSync(at(r, 'atlas/Beta/link')).isSymbolicLink());
    assert.deepEqual(baseline(r), next);
    assert(Object.values(collect(r)).every((v) => v === 'unchanged'));
    assert.deepEqual(requests(r), []);
    pass('nested/top-level/binary/empty deletions coexist with a create and edit beside dirty/untracked/excluded/unsupported siblings');
  }
  for (const issue of ['dirty', 'missing', 'directory', 'symlink', 'alias', 'case-renamed']) {
    const r = fixture(), tree = baseline(r), next = remove(tree, 'deep', 'a'), target = at(r, 'atlas', DEEP);
    if (issue === 'dirty') fs.writeFileSync(target, 'dirty');
    if (['missing', 'directory'].includes(issue)) fs.unlinkSync(target);
    if (issue === 'directory') fs.mkdirSync(target);
    if (issue === 'symlink') { fs.renameSync(target, at(r, 'outside.md')); fs.symlinkSync(at(r, 'outside.md'), target); }
    if (issue === 'alias') fs.writeFileSync(at(r, 'atlas/Alpha/Sub/DEEP.md'), 'alias');
    if (issue === 'case-renamed') fs.renameSync(target, at(r, 'atlas/Alpha/Sub/DEEP.md'));
    assert.deepEqual(pull(r, next), { [DEEP]: issue === 'symlink' ? 'unsupported-kind' : 'pending-local', 'Alpha/a.md': 'completed' });
    assert.deepEqual(baseline(r).deep, tree.deep, 'absence or an unsupported target is not proof of delivery');
    assert.deepEqual(baseline(r).a, next.a);
    assert.deepEqual(journals(r).map((j) => j.path), ['Alpha/a.md']);
    if (issue === 'dirty') assert.equal(read(r, `atlas/${DEEP}`), 'dirty');
    if (issue === 'missing') assert(!exists(r, `atlas/${DEEP}`));
    if (issue === 'directory') assert(fs.lstatSync(target).isDirectory());
    if (issue === 'symlink') assert(fs.lstatSync(target).isSymbolicLink());
    if (issue === 'alias') assert.deepEqual([read(r, `atlas/${DEEP}`), read(r, 'atlas/Alpha/Sub/DEEP.md')], ['deep', 'alias']);
    if (issue === 'case-renamed') assert.equal(read(r, 'atlas/Alpha/Sub/DEEP.md'), 'deep');
    pass(`${issue} target stops only itself before a journal; a disjoint sibling deletion proceeds`);
  }
  for (const kind of ['unknown', 'conflict', 'accepted']) {
    const r = fixture(), tree = baseline(r);
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'local-a');
    const [id] = freeze(r).frozen, [box] = boxes(r);
    if (kind !== 'unknown') save(at(state(r), 'outcomes'), `${id}.json`, { kind, reason: 'test', generation: 11 });
    const requestBytes = read(r, `state/outbox/${id}.json`);
    const outcomeBytes = kind === 'unknown' ? null : read(r, `state/outcomes/${id}.json`);
    const next = remove(tree, 'a', 'deep');
    assert.deepEqual(pull(r, next), { 'Alpha/a.md': 'fenced', [DEEP]: 'completed' });
    assert.equal(read(r, 'atlas/Alpha/a.md'), 'local-a');
    assert.equal(read(r, `state/objects/${hash('local-a')}`), 'local-a');
    assert.equal(read(r, `state/outbox/${id}.json`), requestBytes);
    assert.equal(kind === 'unknown' ? null : read(r, `state/outcomes/${id}.json`), outcomeBytes);
    assert.deepEqual(boxes(r), [box]);
    assert.deepEqual([baseline(r).a, baseline(r).deep], [tree.a, next.deep]);
    assert.deepEqual(freeze(r), idle, 'sibling deletion adds no duplicate candidate or false deletion');
    pass(`${kind} edit request keeps its target, exact record, outcome and bytes; an unrelated same-owner deletion installs`);
  }
  {
    const r = fixture(), tree = baseline(r);
    const record = { request: { id: 'claims', operations: [{ op: 'edit', entry: 'a', expected: 0, hash: tree.a.hash }] },
      owners: ['alpha', 'beta'], before: { a: tree.a, b: tree.b },
      after: { a: tree.a, b: tree.b, claim: { ...tree.deep, name: 'DEEP.md' } }, structure: [] };
    save(at(state(r), 'outbox'), 'claims.json', record);
    const next = remove(tree, 'deep', 'b', 'bin', 'top');
    assert.deepEqual(pull(r, next), { [DEEP]: 'fenced', 'Beta/b.md': 'fenced', 'Beta/bin.dat': 'completed', 'top.md': 'completed' });
    assert.deepEqual([read(r, `atlas/${DEEP}`), read(r, 'atlas/Beta/b.md')], ['deep', 'beta-b']);
    assert.deepEqual([baseline(r).deep, baseline(r).b], [tree.deep, tree.b]);
    assert.deepEqual(boxes(r), [record]);
    assert.equal(journals(r).length, 2);
    pass('explicit before/after identities and a different ID claiming the case-fold path both fence deletion; disjoint files progress');
  }
  for (const type of ['structure', 'non-edit', 'ambiguous']) {
    const r = fixture(), tree = baseline(r);
    const record = { request: { id: 'q', operations: [{ op: type === 'non-edit' ? 'delete' : 'edit', entry: type === 'ambiguous' ? 'missing' : 'a' }] },
      owners: ['alpha'], before: {}, after: {}, structure: type === 'structure' ? ['delete:a'] : [] };
    save(at(state(r), 'outbox'), 'q.json', record);
    assert.deepEqual(pull(r, remove(tree, 'deep', 'top')), { alpha: 'fenced', 'top.md': 'completed' });
    assert.deepEqual(baseline(r).deep, tree.deep);
    assert.equal(read(r, `atlas/${DEEP}`), 'deep');
    assert.deepEqual(boxes(r), [record]);
    pass(`${type} queued request fences its whole owner against deletion; a disjoint owner deletes`);
  }
  for (const phase of ['staged', 'planned', 'held-one', 'held', 'published', 'baseline', 'complete']) {
    const r = fixture(), tree = baseline(r), next = remove(tree, 'deep'), before = inodes(r, kept), original = ino(r, DEEP);
    crash(r, next, phase);
    assert.deepEqual(baseline(r), ['baseline', 'complete'].includes(phase) ? next : tree);
    assert.deepEqual(pull(r, next), phase === 'complete' ? {} : { [DEEP]: 'completed' });
    assert(!exists(r, `atlas/${DEEP}`));
    assert.deepEqual(inodes(r, kept), before);
    assert.equal(fs.lstatSync(held(r, DEEP)).ino, original);
    assert.deepEqual(baseline(r), next);
    assert.deepEqual(journals(r).map((j) => j.phase), ['complete'], 'orphan stage is not a duplicate durable journal');
    assert.deepEqual(Object.values(collect(r)), ['unchanged']);
    fs.writeFileSync(at(r, 'atlas', DEEP), 'deep');
    assert.deepEqual(pull(r, next), {}); assert.equal(read(r, `atlas/${DEEP}`), 'deep');
    fs.writeFileSync(at(r, 'atlas', DEEP), 'later-save');
    assert.deepEqual(pull(r, next), {}); assert.equal(read(r, `atlas/${DEEP}`), 'later-save');
    fs.unlinkSync(at(r, 'atlas', DEEP));
    assert.deepEqual(pull(r, next), {}); assert(!exists(r, `atlas/${DEEP}`));
    assert.equal(fs.readFileSync(held(r, DEEP), 'utf8'), 'deep');
    pass(`${phase}: fresh-process SIGKILL recovers one deletion; replay leaves an equal-byte recreation, later save and deletion alone`);
  }
  for (const change of ['equal', 'different']) {
    const r = fixture(), next = remove(baseline(r), 'deep');
    crash(r, next, 'baseline');
    fs.writeFileSync(at(r, 'atlas', DEEP), change === 'equal' ? 'deep' : 'other');
    assert.deepEqual(pull(r, next), { [DEEP]: 'completed' });
    assert.equal(read(r, `atlas/${DEEP}`), change === 'equal' ? 'deep' : 'other');
    assert.equal(journals(r)[0].phase, 'complete');
    pass(`after baseline merge before completion: ${change} recreation is left alone during local completion`);
  }
  for (const phase of ['held-one', 'held', 'published']) {
    for (const how of ['equal', 'alias']) {
      const r = fixture(), tree = baseline(r), next = remove(tree, 'deep'), original = ino(r, DEEP);
      crash(r, next, phase);
      const rel = how === 'alias' ? 'Alpha/Sub/DEEP.md' : DEEP;
      fs.writeFileSync(at(r, 'atlas', rel), 'deep');
      const n = ino(r, rel);
      assert.deepEqual(pull(r, next), { [DEEP]: 'occupied' });
      assert.deepEqual(pull(r, next), { [DEEP]: 'occupied' });
      assert.equal(ino(r, rel), n);
      assert.equal(read(r, `atlas/${rel}`), 'deep');
      assert.deepEqual(baseline(r), tree, 'a recreated source stops delivery even with equal bytes');
      assert.deepEqual(journals(r).map((j) => j.phase), [phase === 'published' ? 'published' : 'held']);
      assert.equal(fs.lstatSync(held(r, DEEP)).ino, original, 'no second occupant is taken');
      fs.unlinkSync(at(r, 'atlas', rel));
      assert.deepEqual(pull(r, next), { [DEEP]: 'completed' });
      assert.deepEqual(baseline(r), next);
      pass(`${phase}: ${how} recreation after displacement survives and stops acknowledgement; clearing it resumes the same inode`);
    }
  }
  for (const how of ['dirty-before-hold', 'dirty-after-planned', 'replaced-after-planned']) {
    const r = fixture(), tree = baseline(r), next = remove(tree, 'deep');
    if (how === 'dirty-before-hold') assert.deepEqual(pull(r, next, how), { [DEEP]: 'changed-tree' });
    else {
      crash(r, next, 'planned');
      if (how === 'dirty-after-planned') fs.writeFileSync(at(r, 'atlas', DEEP), 'deep!');
      else { fs.renameSync(at(r, 'atlas', DEEP), at(r, 'moved-original')); fs.writeFileSync(at(r, 'atlas', DEEP), 'deep'); }
      assert.deepEqual(pull(r, next), { [DEEP]: 'changed-tree' });
    }
    const replacement = ino(r, DEEP);
    assert.equal(journals(r)[0].phase, 'cancelled');
    assert.deepEqual(fs.readdirSync(path.dirname(held(r, DEEP))), [], 'nothing displaced');
    assert.equal(read(r, `atlas/${DEEP}`), how === 'replaced-after-planned' ? 'deep' : 'deep!');
    assert.deepEqual(baseline(r).deep, tree.deep);
    if (how === 'replaced-after-planned') {
      // No permanent identity index: a fresh plan reviews current matching bytes and retains that inode instead.
      assert.deepEqual(pull(r, next), { [DEEP]: 'completed' });
      assert.equal(fs.lstatSync(at(state(r), 'ops', journals(r).find((j) => j.phase === 'complete').id, 'held', 'deep.md')).ino, replacement);
      assert.equal(read(r, 'moved-original'), 'deep');
    } else {
      assert.deepEqual(pull(r, next), { [DEEP]: 'pending-local' });
      assert.equal(journals(r).length, 1);
    }
    pass(`${how}: observed source change before displacement durably cancels the plan without moving anything`);
  }
  for (const phase of ['held', 'published']) {
    for (const change of ['write', 'missing', 'replaced']) {
      const r = fixture(), tree = baseline(r), next = remove(tree, 'deep');
      const fd = fs.openSync(at(r, 'atlas', DEEP), 'r+');
      try {
        crash(r, next, phase);
        const h = held(r, DEEP);
        if (change === 'write') { fs.writeSync(fd, 'L', 0, 'utf8'); fs.fsyncSync(fd); }
        if (change !== 'write') fs.renameSync(h, at(r, 'evidence'));
        if (change === 'replaced') fs.writeFileSync(h, 'deep');
        // A replacement inode is refused by the existing held-identity check before the content comparison.
        const reason = change === 'replaced' && phase === 'held' ? 'held-identity-review' : 'changed-held-review';
        assert.deepEqual(pull(r, next), { [DEEP]: reason });
        assert.deepEqual(baseline(r), tree);
        assert(!exists(r, `atlas/${DEEP}`), 'nothing is fabricated at the live path');
        assert.equal(journals(r)[0].phase, phase);
        if (change === 'write') assert.equal(fs.readFileSync(h, 'utf8'), 'Leep');
        if (change === 'replaced') assert.equal(fs.readFileSync(h, 'utf8'), 'deep');
        pass(`${phase}: ${change} held original before acknowledgement pins the operation and its evidence`);
      } finally { fs.closeSync(fd); }
    }
  }
  {
    const r = fixture(), next = remove(baseline(r), 'deep');
    const fd = fs.openSync(at(r, 'atlas', DEEP), 'r+');
    try {
      assert.deepEqual(pull(r, next), { [DEEP]: 'completed' });
      fs.ftruncateSync(fd, 0); fs.writeSync(fd, 'late', 0, 'utf8'); fs.fsyncSync(fd);
      assert(!exists(r, `atlas/${DEEP}`), 'a late write does not resurrect the live name');
      const [j] = journals(r);
      assert.deepEqual(collect(r), { [j.id]: 'captured' });
      assert.deepEqual(requests(r), [{ id: `${j.id}:deep:${hash('late').slice(0, 16)}`,
        operations: [{ op: 'edit', entry: 'deep', expected: 0, hash: hash('late') }] }]);
      assert.equal(read(r, `state/captures/${hash('late')}`), 'late');
      assert.deepEqual(collect(r), { [j.id]: 'captured' });
      assert.equal(requests(r).length, 1, 'stable capture identity');
      assert.deepEqual(pull(r, next), {});
      assert.deepEqual(freeze(r), idle, 'held late write is neither live content nor a resurrection');
      pass('late write through a retained descriptor is captured once at the pre-install content version with exact bytes');
    } finally { fs.closeSync(fd); }
  }
  for (const change of ['missing', 'replaced']) {
    const r = fixture(), next = remove(baseline(r), 'deep');
    assert.deepEqual(pull(r, next), { [DEEP]: 'completed' });
    const h = held(r, DEEP);
    fs.renameSync(h, at(r, 'evidence'));
    if (change === 'replaced') fs.writeFileSync(h, 'other');
    assert.deepEqual(Object.values(collect(r)), ['held-review']);
    assert.deepEqual(requests(r), [], 'no fabricated capture');
    pass(`${change} held original after completion stays explicit review, not a fabricated capture`);
  }
  for (const phase of ['before-plan', 'planned', 'held', 'published']) {
    for (const issue of ['missing', 'symlink', 'alias', 'top-alias', phase === 'before-plan' ? 'file' : 'replaced']) {
      const r = fixture(), tree = baseline(r), next = remove(tree, 'deep');
      if (phase !== 'before-plan') crash(r, next, phase);
      if (issue === 'alias') fs.mkdirSync(at(r, 'atlas/Alpha/SUB'));
      else if (issue === 'top-alias') fs.mkdirSync(at(r, 'atlas/ALPHA'));
      else {
        fs.renameSync(at(r, 'atlas/Alpha/Sub'), at(r, 'original'));
        if (issue === 'symlink') fs.symlinkSync(at(r, 'original'), at(r, 'atlas/Alpha/Sub'));
        if (issue === 'replaced') fs.mkdirSync(at(r, 'atlas/Alpha/Sub'));
        if (issue === 'file') fs.writeFileSync(at(r, 'atlas/Alpha/Sub'), 'occupant');
      }
      assert.deepEqual(pull(r, next), { [DEEP]: 'ancestor-review' });
      assert.deepEqual(baseline(r), tree);
      assert.deepEqual(journals(r).map((j) => j.phase), phase === 'before-plan' ? [] : [phase === 'planned' ? 'cancelled' : phase]);
      if (issue === 'alias') fs.rmdirSync(at(r, 'atlas/Alpha/SUB'));
      else if (issue === 'top-alias') fs.rmdirSync(at(r, 'atlas/ALPHA'));
      else {
        if (issue !== 'missing') fs.rmSync(at(r, 'atlas/Alpha/Sub'), { recursive: true });
        fs.renameSync(at(r, 'original'), at(r, 'atlas/Alpha/Sub'));
      }
      assert.deepEqual(pull(r, next), { [DEEP]: 'completed' });
      assert(!exists(r, `atlas/${DEEP}`));
      assert.equal(read(r, 'atlas/Alpha/a.md'), 'alpha-a');
      assert.deepEqual(baseline(r), next);
      pass(`${phase} ${issue} ancestry: no-follow identity/alias guard refuses displacement and acknowledgement, restores safely`);
    }
  }
  for (const phase of ['planned', 'held', 'published']) {
    const r = fixture(), tree = baseline(r), next = remove(tree, 'deep');
    crash(r, next, phase);
    const saved = load(state(r), 'baseline.json');
    save(state(r), 'baseline.json', { ...saved, tree: { ...tree, sub: { ...tree.sub, place: 1 } } });
    assert.deepEqual(pull(r, next), { [DEEP]: 'baseline-review', alpha: 'fenced' });
    assert.deepEqual(baseline(r).deep, tree.deep);
    assert.deepEqual(journals(r)[0].ancestors.sub, tree.sub);
    save(state(r), 'baseline.json', saved);
    assert.deepEqual(pull(r, next), { [DEEP]: 'completed' });
    pass(`${phase}: original logical ancestor baseline placement is pinned, not refreshed on recovery`);
  }
  for (const problem of ['baseline-missing', 'baseline-changed', 'baseline-namespace', 'root-missing', 'root-replaced', 'config-missing', 'config-changed']) {
    const r = fixture(), tree = baseline(r), next = remove(tree, 'deep');
    crash(r, next, 'published');
    const saved = load(state(r), 'baseline.json');
    if (problem === 'baseline-missing') fs.unlinkSync(at(state(r), 'baseline.json'));
    if (problem === 'baseline-changed') save(state(r), 'baseline.json', { ...saved, tree: { ...tree, deep: { ...tree.deep, content: 5 } } });
    if (problem === 'baseline-namespace') save(state(r), 'baseline.json', { ...saved, tree: { ...tree, other: { ...tree.a, parent: 'sub', name: 'DEEP.md' } } });
    if (problem.startsWith('root-')) {
      fs.renameSync(at(r, 'atlas'), at(r, 'original'));
      if (problem === 'root-replaced') fs.mkdirSync(at(r, 'atlas'));
    }
    if (problem === 'config-missing') fs.unlinkSync(at(state(r), 'config.json'));
    if (problem === 'config-changed') fs.writeFileSync(at(state(r), 'config.json'), '{}');
    // Drifted baseline makes the same tombstone ineligible; the whole-owner fallback respects the active file journal.
    const expected = ['baseline-changed', 'baseline-namespace'].includes(problem) ? { [DEEP]: 'baseline-review', alpha: 'fenced' }
      : { '*': `${problem.split('-')[0]}-review` };
    assert.deepEqual(pull(r, next), expected);
    assert.deepEqual(journals(r).map((j) => j.phase), ['published']);
    assert.equal(fs.readFileSync(held(r, DEEP), 'utf8'), 'deep');
    if (problem === 'baseline-missing') assert(!fs.existsSync(at(state(r), 'baseline.json')), 'journal does not reconstruct a lost baseline');
    if (!problem.startsWith('baseline-')) assert.deepEqual(load(state(r), 'baseline.json'), saved);
    else if (problem !== 'baseline-missing') assert.notDeepEqual(baseline(r).deep, next.deep);
    pass(`${problem}: absent live name after displacement is not acknowledged as delivery`);
  }
  for (const kind of ['no-place-advance', 'place-skip', 'move-delete', 'dangling-parent', 'edit-delete', 'kind-change',
    'missing-record', 'directory-delete', 'same-path-create', 'alias-path-create']) {
    const r = fixture(), tree = baseline(r);
    let next = remove(tree, 'deep');
    if (kind === 'no-place-advance') next.deep = { ...tree.deep, deleted: true };
    if (kind === 'place-skip') next.deep = { ...next.deep, place: 2 };
    if (kind === 'move-delete') next.deep = { ...next.deep, parent: 'alpha', place: 2 };
    if (kind === 'dangling-parent') next.deep = { ...next.deep, parent: 'missing' };
    if (kind === 'edit-delete') next.deep = { ...next.deep, content: 1, hash: store(hub(r), 'edited') };
    if (kind === 'kind-change') next.deep = { ...next.deep, kind: 'dir', hash: null };
    if (kind === 'missing-record') delete next.deep;
    if (kind === 'directory-delete') next = remove(tree, 'sub');
    if (kind.endsWith('path-create')) next = create(r, next, 'fresh', 'sub', kind === 'alias-path-create' ? 'DEEP.md' : 'deep.md', 'replacement');
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'dirty');
    const alpha = ino(r, 'Alpha');
    // A dangling tombstone is structurally malformed and rejects the snapshot; the others are valid but ineligible.
    assert.deepEqual(pull(r, next), kind === 'dangling-parent' ? { '*': 'unsupported-tree' } : { alpha: 'pending-local' },
      'not split into an independent file deletion');
    assert.deepEqual(baseline(r), tree);
    assert.equal(journals(r).length, 0);
    assert.equal(read(r, `atlas/${DEEP}`), 'deep');
    assert.equal(ino(r, 'Alpha'), alpha);
    if (kind.endsWith('path-create')) {
      fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'alpha-a');
      assert.deepEqual(pull(r, next), { alpha: 'completed' });
      assert(!('file' in journals(r)[0]), 'same-path replacement stays one whole-owner component');
      assert.notEqual(ino(r, 'Alpha'), alpha);
      assert.equal(read(r, `atlas/Alpha/Sub/${kind === 'alias-path-create' ? 'DEEP.md' : 'deep.md'}`), 'replacement');
      assert.deepEqual(baseline(r), next);
    }
    pass(`${kind}: ${kind === 'dangling-parent' ? 'malformed tombstone is rejected' : 'unsafe or mixed transition stays conservative whole-owner'}, never an isolated deletion`);
  }
  {
    const r = fixture(), tree = baseline(r), next = remove(tree, 'deep');
    crash(r, next, 'held');
    fs.writeFileSync(at(r, 'atlas', DEEP), 'recreated');
    assert.deepEqual(pull(r, next), { [DEEP]: 'occupied' });
    const original = structuredClone(journals(r)[0]);
    assert.deepEqual(pull(r, create(r, next, 'other-id', 'sub', 'DEEP.md', 'different-intent')), { [DEEP]: 'occupied', alpha: 'fenced' });
    assert.deepEqual(pull(r, edit(r, tree, 'deep', 'later-edit')), { [DEEP]: 'occupied' });
    assert.equal(journals(r).length, 1, 'neither a different ID at the path nor the same ID starts new work');
    const later = edit(r, create(r, next, 'disjoint', 'sub', 'other.md', 'other'), 'a', 'alpha-2');
    assert.deepEqual(pull(r, later), { [DEEP]: 'occupied', 'Alpha/Sub/other.md': 'completed', 'Alpha/a.md': 'completed' });
    assert.deepEqual(journals(r).find((j) => j.file === 'deep'), original);
    assert.equal(read(r, `atlas/${DEEP}`), 'recreated');
    assert(!exists(r, 'atlas/Alpha/Sub/DEEP.md'));
    assert.deepEqual([baseline(r).deep, baseline(r)['other-id']], [tree.deep, undefined]);
    pass('unfinished deletion reserves its identity and path; same-path replacement stays whole-owner and fenced, disjoint files progress');
  }
  for (const phase of ['held-one', 'held', 'published']) {
    const r = fixture(), next = remove(baseline(r), 'deep');
    crash(r, next, phase);
    assert.deepEqual(freeze(r), { frozen: [], stopped: { alpha: 'journal-reserved' } });
    assert.equal(boxes(r).length, 0, 'displaced absence is not a local deletion');
    assert.deepEqual(pull(r, next), { [DEEP]: 'completed' });
    assert.deepEqual(freeze(r), idle, 'delivered tombstone is not an outgoing deletion');
    fs.writeFileSync(at(r, 'atlas', DEEP), 'recreated-local');
    assert.equal(freeze(r).frozen.length, 1);
    const [op] = boxes(r)[0].request.operations;
    assert.deepEqual([op.op, op.parent, op.name, op.hash], ['create', 'sub', 'deep.md', hash('recreated-local')]);
    assert.notEqual(op.entry, 'deep', 'a local recreation gets a fresh identity, not resurrection');
    pass(`${phase}: real scan reserves the owner during deletion, then treats a later local file as a conditional fresh creation`);
  }
  {
    const r = fixture(), tree = baseline(r), next = remove(tree, 'deep');
    crash(r, next, 'held');
    crash(r, edit(r, tree, 'deep', 'later-head'), 'baseline');
    assert.deepEqual(baseline(r).deep, next.deep);
    assert.deepEqual(journals(r).map((j) => j.after), [{ deep: next.deep }]);
    assert(!exists(r, `atlas/${DEEP}`));
    pass('a changed hub snapshot during recovery cannot rewrite captured deletion intent');
  }
  {
    const r = fixture(), tree = baseline(r), next = remove(tree, 'deep'), original = ino(r, DEEP);
    const code = `import importlib,json,os,signal,sys\nfrom pathlib import Path\nm=importlib.import_module('incoming-journal')\noriginal=m.native.exclusive\ndef interrupted(src,name,dst,target):\n    def killed(fd):\n        os.kill(os.getpid(),signal.SIGKILL)\n    m.native.os.fsync=killed\n    original(src,name,dst,target)\nm.native.exclusive=interrupted\nv=json.load(sys.stdin)\nm.pull(Path(sys.argv[1]),v['tree'],v['objects'])\n`;
    const c = spawnSync('python3', ['-B', '-c', code, r], { cwd: fileURLToPath(new URL('.', import.meta.url)),
      input: JSON.stringify({ tree: next, objects: at(hub(r), 'objects') }), encoding: 'utf8', timeout: 120000 });
    assert.equal(c.signal, 'SIGKILL', c.stderr);
    assert(!exists(r, `atlas/${DEEP}`));
    assert.equal(fs.lstatSync(held(r, DEEP)).ino, original);
    assert.equal(journals(r)[0].phase, 'planned');
    assert.deepEqual(baseline(r), tree);
    // Instrument fresh-process recovery: both the source parent and held directory must be flushed.
    const verify = `import importlib,json,os,sys\nfrom pathlib import Path\nm=importlib.import_module('incoming-journal')\noriginal=m.os.fsync\nseen=set()\ndef flush(fd):\n    seen.add(tuple(m.identity(os.fstat(fd))))\n    original(fd)\nm.os.fsync=flush\nv=json.load(sys.stdin)\nprint(json.dumps(m.pull(Path(sys.argv[1]),v['tree'],v['objects'])))\nassert tuple(m.identity(os.stat(sys.argv[1]+'/atlas/Alpha/Sub'))) in seen\nassert any(tuple(m.identity(p.stat())) in seen for p in (Path(sys.argv[1])/'state'/'ops').glob('*/held')),seen\n`;
    const recovered = spawnSync('python3', ['-B', '-c', verify, r], { cwd: fileURLToPath(new URL('.', import.meta.url)),
      input: JSON.stringify({ tree: next, objects: at(hub(r), 'objects') }), encoding: 'utf8', timeout: 120000 });
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.deepEqual(JSON.parse(recovered.stdout), { [DEEP]: 'completed' });
    assert.equal(fs.lstatSync(held(r, DEEP)).ino, original, 'recovery keeps the same retained inode');
    assert.deepEqual(baseline(r), next);
    assert.equal(journals(r).length, 1);
    pass('SIGKILL inside native displacement before parent fsync: recovery flushes source parent and held before acknowledgement');
  }
  for (const issue of ['collision', 'cycle', 'malformed']) {
    const r = fixture(), tree = baseline(r), next = remove(tree, 'deep');
    if (issue === 'collision') next.dup = { ...tree.a, name: 'A.MD' };
    if (issue === 'cycle') next.sub = { ...next.sub, parent: 'sub' };
    if (issue === 'malformed') delete next.deep.name;
    assert.deepEqual(pull(r, next), issue === 'collision' ? { alpha: 'collision-review' } : { '*': 'unsupported-tree' });
    assert.deepEqual(baseline(r), tree);
    assert.equal(journals(r).length, 0);
    assert.equal(read(r, `atlas/${DEEP}`), 'deep');
    pass(`${issue}: malformed or colliding incoming namespace cannot fabricate a deletion`);
  }
  console.log(`PASS ${groups} database-free file-delete groups; synthetic hub, SIGKILL only, no Postgres, Mac or power-loss proof`);
} finally {
  for (const r of fixtures) fs.rmSync(r, { recursive: true, force: true });
}
