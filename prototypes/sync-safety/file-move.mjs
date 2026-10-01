// THROWAWAY: database-free incoming known-ID regular-file move checks; synthetic hub, serialized worker, SIGKILL only.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hash, store } from './hub-commit.mjs';
import { save, load } from './scan-fallback.mjs';
import { decide, location, subtree } from './directory-safety.mjs';
import { python } from './incoming-journal.mjs';
import { freeze } from './scan-incoming.mjs';

const at = path.join, fixtures = [], failed = [];
let groups = 0;
// Every group runs, so a red run names each failing case instead of only the first.
function group(label, fn) {
  try { fn(); groups++; console.log(`PASS ${label}`); } catch (error) { failed.push(label); console.log(`FAIL ${label}: ${error.message}`); }
}
const state = (r) => at(r, 'state');
const hub = (r) => at(r, 'hub');
const baseline = (r) => load(state(r), 'baseline.json').tree;
const exists = (r, rel) => fs.existsSync(at(r, rel));
const read = (r, rel) => fs.readFileSync(at(r, rel), 'utf8');
const ino = (r, rel) => fs.lstatSync(at(r, 'atlas', rel)).ino;
const journals = (r) => fs.readdirSync(at(state(r), 'ops')).filter((n) => exists(r, `state/ops/${n}/journal.json`))
  .map((n) => load(at(state(r), 'ops', n), 'journal.json'));
const opOf = (r, rel) => journals(r).find((j) => j.path === rel && j.phase !== 'cancelled') ?? journals(r).find((j) => j.path === rel);
// The retained original keeps its SOURCE basename under held/.
const heldOf = (r, rel) => { const j = opOf(r, rel); return at(state(r), 'ops', j.id, 'held', (j.source ?? j.path).split('/').at(-1)); };
const stagedOf = (r, rel) => at(state(r), 'ops', opOf(r, rel).id, 'staged');
const boxes = (r) => fs.readdirSync(at(state(r), 'outbox')).filter((n) => n.endsWith('.json')).sort()
  .map((n) => load(at(state(r), 'outbox'), n));
const requests = (r) => fs.readdirSync(at(state(r), 'held-requests')).map((n) => load(at(state(r), 'held-requests'), n));
// Every Atlas path with its inode and bytes: any displacement, publication or rewrite changes it.
const atlas = (r) => fs.readdirSync(at(r, 'atlas'), { recursive: true }).sort().map((rel) => {
  const s = fs.lstatSync(at(r, 'atlas', rel));
  return [rel, s.ino, s.isFile() ? fs.readFileSync(at(r, 'atlas', rel)).toString('base64') : s.isSymbolicLink() ? 'link' : 'dir'];
});
const without = (list, rels) => list.filter(([rel]) => !rels.includes(rel));
const DEEP = 'Alpha/Sub/deep.md', DEST = 'Beta/moved.md';
const binary = Buffer.from([0, 255, 3, 10]);
function fixture() {
  const r = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-move-'));
  fixtures.push(r);
  for (const d of ['hub/objects', 'atlas/Alpha/Sub', 'atlas/Beta', 'atlas/Gamma', 'state/ops', 'state/objects', 'state/captures',
    'state/held-requests', 'state/held-outcomes', 'state/outbox', 'state/outcomes', 'state/sent']) fs.mkdirSync(at(r, d), { recursive: true });
  const entry = (parent, name, kind, body) => ({ parent, name, kind, content: 0, place: 0,
    hash: body === undefined ? null : store(hub(r), body), deleted: false });
  // twin has deep's exact bytes under a separate identity.
  const tree = { root: entry(null, '', 'dir'), alpha: entry('root', 'Alpha', 'dir'), sub: entry('alpha', 'Sub', 'dir'),
    a: entry('alpha', 'a.md', 'file', 'alpha-a'), deep: entry('sub', 'deep.md', 'file', 'deep'),
    beta: entry('root', 'Beta', 'dir'), b: entry('beta', 'b.md', 'file', 'beta-b'), bin: entry('beta', 'bin.dat', 'file', binary),
    empty: entry('beta', 'empty', 'file', ''), twin: entry('beta', 'twin.md', 'file', 'deep'),
    gamma: entry('root', 'Gamma', 'dir'), g: entry('gamma', 'g.md', 'file', 'gamma'), top: entry('root', 'top.md', 'file', 'top') };
  for (const [rel, body] of [['Alpha/a.md', 'alpha-a'], [DEEP, 'deep'], ['Beta/b.md', 'beta-b'], ['Beta/bin.dat', binary],
    ['Beta/empty', ''], ['Beta/twin.md', 'deep'], ['Gamma/g.md', 'gamma'], ['top.md', 'top']]) fs.writeFileSync(at(r, 'atlas', rel), body);
  const config = JSON.stringify({ threshold: 10 });
  fs.writeFileSync(at(state(r), 'config.json'), config);
  const s = fs.statSync(at(r, 'atlas'));
  save(state(r), 'baseline.json', { root: [s.dev, s.ino], policy: hash(config), generation: 10, tree });
  return r;
}
// The exact hub record from the explicit-ID metadata helper: same entry, new parent/name, placement advanced by one.
const move = (tree, id, parent, name) => {
  const decision = decide(tree, { op: 'move', entry: id, parent, name, from: location(tree, id), to: location(tree, parent) });
  assert(decision.tree, decision.reason);
  return decision.tree;
};
const remove = (tree, id) => {
  const decision = decide(tree, { op: 'delete', entry: id, expected: subtree(tree, id) });
  assert(decision.tree, decision.reason);
  return decision.tree;
};
const create = (r, tree, id, parent, name, body) =>
  ({ ...tree, [id]: { parent, name, kind: 'file', content: 0, place: 0, hash: store(hub(r), body), deleted: false } });
const edit = (r, tree, id, body) => ({ ...tree, [id]: { ...tree[id], content: tree[id].content + 1, hash: store(hub(r), body) } });
const moved = (tree) => move(tree, 'deep', 'beta', 'moved.md');
const child = (r, tree, fault = '') => python('pull', r, { tree, objects: at(hub(r), 'objects') }, fault);
const pull = (r, tree, fault = '') => { const c = child(r, tree, fault); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
const crash = (r, tree, fault) => { const c = child(r, tree, fault); assert.equal(c.signal, 'SIGKILL', c.stderr + c.stdout); };
const collect = (r) => { const c = python('collect', r); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
const idle = { frozen: [], stopped: {} };
const here = fileURLToPath(new URL('.', import.meta.url));
// Kill inside the next native exclusive rename, after the rename but before its parent fsyncs.
const interrupt = `import importlib,json,os,signal,sys\nfrom pathlib import Path\nm=importlib.import_module('incoming-journal')\noriginal=m.native.exclusive\ndef interrupted(src,name,dst,target):\n    def killed(fd):\n        os.kill(os.getpid(),signal.SIGKILL)\n    m.native.os.fsync=killed\n    original(src,name,dst,target)\nm.native.exclusive=interrupted\nv=json.load(sys.stdin)\nm.pull(Path(sys.argv[1]),v['tree'],v['objects'])\n`;
// Compare directory identities so the same flush check works without Linux /proc paths.
const flushes = `import importlib,json,os,sys\nfrom pathlib import Path\nm=importlib.import_module('incoming-journal')\noriginal=m.os.fsync\nseen=set()\ndef flush(fd):\n    seen.add(':'.join(map(str,m.identity(os.fstat(fd)))))\n    original(fd)\nm.os.fsync=flush\nv=json.load(sys.stdin)\nresult=m.pull(Path(sys.argv[1]),v['tree'],v['objects'])\nprint(json.dumps({'result':result,'seen':sorted(seen)}))\n`;
const py = (code, r, tree) => spawnSync('python3', ['-B', '-c', code, r], { cwd: here,
  input: JSON.stringify({ tree, objects: at(hub(r), 'objects') }), encoding: 'utf8', timeout: 120000 });

try {
  group('nested cross-owner move changes only its two names; the actual original is held and private hub bytes are published', () => {
    const r = fixture(), tree = baseline(r), original = ino(r, DEEP), others = without(atlas(r), [DEEP]);
    const next = moved(tree);
    assert.deepEqual(next.deep, { ...tree.deep, parent: 'beta', name: 'moved.md', place: 1 });
    assert.deepEqual(pull(r, next), { [DEST]: 'completed' });
    assert.deepEqual(without(atlas(r), [DEST]), others, 'source/destination directories and siblings keep inodes and bytes');
    assert(!exists(r, `atlas/${DEEP}`));
    assert.equal(read(r, `atlas/${DEST}`), 'deep');
    const h = fs.lstatSync(heldOf(r, DEST)), d = fs.lstatSync(at(r, 'atlas', DEST));
    assert.equal(h.ino, original, 'the actual original inode is retained under its source basename');
    assert.notEqual(d.ino, original);
    assert.deepEqual([h.nlink, d.nlink], [1, 1], 'the live destination is not a hard-link alias of mutable held bytes');
    assert.equal(fs.readFileSync(heldOf(r, DEST), 'utf8'), 'deep');
    assert.deepEqual(baseline(r), next);
    assert.equal(load(state(r), 'baseline.json').generation, 10, 'delivery does not advance global coverage');
    const [j] = journals(r);
    assert.deepEqual([j.file, j.source, j.path, j.phase, j.keys, j.old_roots, j.new_roots],
      ['deep', DEEP, DEST, 'complete', ['alpha', 'beta'], ['deep.md'], ['moved.md']]);
    assert.deepEqual([j.before, j.after], [{ deep: tree.deep }, { deep: next.deep }]);
    assert.deepEqual([Object.keys(j.source_pins), Object.keys(j.pins)], [['Alpha', 'Alpha/Sub'], ['Beta']]);
    assert.deepEqual(j.ancestors, { sub: tree.sub, alpha: tree.alpha, beta: tree.beta, root: tree.root }, 'union of both logical ancestries');
    assert.equal(j.old['deep.md'][1][1], original);
    assert.equal(j.new['moved.md'][1][1], d.ino);
    assert.deepEqual(fs.readdirSync(stagedOf(r, DEST)), []);
    assert.deepEqual(pull(r, next), {});
    assert.deepEqual(collect(r), { [j.id]: 'unchanged' });
    assert.deepEqual(requests(r), []);
  });
  for (const [label, id, parent, name, from, to, keys] of [
    ['same-parent rename', 'a', 'alpha', 'renamed.md', 'Alpha/a.md', 'Alpha/renamed.md', ['alpha']],
    ['nested to top-level', 'deep', 'root', 'deep.md', DEEP, 'deep.md', ['alpha', 'deep.md']],
    ['top-level into nested', 'top', 'sub', 'top.md', 'top.md', 'Alpha/Sub/top.md', ['alpha', 'top.md']],
    ['top-level rename', 'top', 'root', 'Other.md', 'top.md', 'Other.md', ['other.md', 'top.md']],
    ['case-only', 'b', 'beta', 'B.md', 'Beta/b.md', 'Beta/B.md', ['beta']],
    ['top-level case-only', 'top', 'root', 'TOP.md', 'top.md', 'TOP.md', ['top.md']],
    ['binary cross-owner', 'bin', 'gamma', 'bin.dat', 'Beta/bin.dat', 'Gamma/bin.dat', ['beta', 'gamma']],
    ['empty cross-owner rename', 'empty', 'alpha', 'EMPTY', 'Beta/empty', 'Alpha/EMPTY', ['alpha', 'beta']]]) {
    group(`${label}: only the moved file's names change; the original inode is held, exact bytes published`, () => {
      const r = fixture(), tree = baseline(r), bytes = fs.readFileSync(at(r, 'atlas', from)), original = ino(r, from);
      const others = without(atlas(r), [from]), next = move(tree, id, parent, name);
      assert.deepEqual(pull(r, next), { [to]: 'completed' });
      assert.deepEqual(without(atlas(r), [to]), others);
      assert.deepEqual(fs.readFileSync(at(r, 'atlas', to)), bytes);
      const source = path.basename(from).toLowerCase();
      assert.deepEqual(fs.readdirSync(path.dirname(at(r, 'atlas', from))).filter((n) => n.toLowerCase() === source),
        from.toLowerCase() === to.toLowerCase() ? [path.basename(to)] : [], 'source spelling is gone; case-only keeps only the new one');
      assert.equal(fs.lstatSync(heldOf(r, to)).ino, original);
      assert.notEqual(ino(r, to), original);
      assert.deepEqual(baseline(r), next);
      assert.deepEqual(opOf(r, to).keys, keys);
      assert.deepEqual(pull(r, next), {});
    });
  }
  group('moves, create, edit and delete split as disjoint file operations beside dirty/untracked/excluded/unsupported siblings', () => {
    const r = fixture(), tree = baseline(r);
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'dirty');
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/untracked'), 'untracked');
    fs.mkdirSync(at(r, 'atlas/Beta/.git')); fs.writeFileSync(at(r, 'atlas/Beta/.git/config'), 'git');
    fs.symlinkSync('outside-target', at(r, 'atlas/Gamma/link')); // Dangling: the listing must not descend through it.
    const kept = without(atlas(r), [DEEP, 'Beta/b.md', 'Beta/twin.md', 'Gamma/g.md', 'top.md']);
    let next = move(move(move(tree, 'deep', 'beta', 'moved.md'), 'b', 'gamma', 'b.md'), 'twin', 'beta', 'TWIN.md');
    next = remove(create(r, edit(r, next, 'g', 'gamma-2'), 'fresh', 'sub', 'new.md', 'incoming'), 'top');
    assert.deepEqual(pull(r, next), { [DEST]: 'completed', 'Gamma/b.md': 'completed', 'Beta/TWIN.md': 'completed',
      'Alpha/Sub/new.md': 'completed', 'Gamma/g.md': 'completed', 'top.md': 'completed' });
    assert.deepEqual(without(atlas(r), [DEST, 'Gamma/b.md', 'Beta/TWIN.md', 'Alpha/Sub/new.md', 'Gamma/g.md']), kept);
    assert.deepEqual([read(r, 'atlas/Alpha/a.md'), read(r, `atlas/${DEST}`), read(r, 'atlas/Gamma/b.md'), read(r, 'atlas/Beta/TWIN.md')],
      ['dirty', 'deep', 'beta-b', 'deep']);
    assert.equal(read(r, 'atlas/Beta/.git/config'), 'git');
    assert(fs.lstatSync(at(r, 'atlas/Gamma/link')).isSymbolicLink());
    assert.deepEqual(baseline(r), next);
    assert(Object.values(collect(r)).every((v) => v === 'unchanged'));
  });
  group('separate identities with identical bytes: each move retains its own inode, never a byte/path guess', () => {
    const r = fixture(), tree = baseline(r), deep = ino(r, DEEP), twin = ino(r, 'Beta/twin.md');
    const next = move(move(tree, 'deep', 'gamma', 'deep.md'), 'twin', 'sub', 'twin.md');
    assert.deepEqual(pull(r, next), { 'Gamma/deep.md': 'completed', 'Alpha/Sub/twin.md': 'completed' });
    assert.deepEqual([fs.lstatSync(heldOf(r, 'Gamma/deep.md')).ino, fs.lstatSync(heldOf(r, 'Alpha/Sub/twin.md')).ino], [deep, twin]);
    assert.deepEqual([opOf(r, 'Gamma/deep.md').file, opOf(r, 'Alpha/Sub/twin.md').file], ['deep', 'twin']);
    assert.deepEqual(baseline(r), next);
  });
  for (const issue of ['dirty', 'missing', 'directory', 'symlink', 'alias', 'case-renamed', 'moved-locally']) {
    group(`${issue} source stops only its move before a journal; a disjoint move proceeds`, () => {
      const r = fixture(), tree = baseline(r), target = at(r, 'atlas', DEEP);
      const next = move(moved(tree), 'g', 'gamma', 'G.md');
      if (issue === 'dirty') fs.writeFileSync(target, 'dirty');
      if (['missing', 'directory'].includes(issue)) fs.unlinkSync(target);
      if (issue === 'directory') fs.mkdirSync(target);
      if (issue === 'symlink') { fs.renameSync(target, at(r, 'outside.md')); fs.symlinkSync(at(r, 'outside.md'), target); }
      if (issue === 'alias') fs.writeFileSync(at(r, 'atlas/Alpha/Sub/DEEP.md'), 'deep');
      if (issue === 'case-renamed') fs.renameSync(target, at(r, 'atlas/Alpha/Sub/DEEP.md'));
      if (issue === 'moved-locally') fs.renameSync(target, at(r, 'atlas', DEST));
      const files = without(atlas(r), ['Gamma/g.md']);
      assert.deepEqual(pull(r, next), { [DEST]: issue === 'symlink' ? 'unsupported-kind' : 'pending-local', 'Gamma/G.md': 'completed' });
      assert.deepEqual(without(atlas(r), ['Gamma/G.md']), files, 'nothing displaced or published for the stopped move');
      assert.deepEqual([baseline(r).deep, baseline(r).g], [tree.deep, next.g]);
      assert.deepEqual(journals(r).map((j) => j.path), ['Gamma/G.md']);
    });
  }
  for (const occupant of ['equal-file', 'other-file', 'directory', 'symlink', 'alias', 'equal-alias', 'hardlink-alias']) {
    group(`${occupant} destination occupant stops before any journal; the source and occupant stay`, () => {
      const r = fixture(), tree = baseline(r), rel = occupant.includes('alias') ? 'Beta/MOVED.md' : DEST, target = at(r, 'atlas', rel);
      if (['equal-file', 'equal-alias'].includes(occupant)) fs.writeFileSync(target, 'deep');
      if (['other-file', 'alias'].includes(occupant)) fs.writeFileSync(target, 'other');
      if (occupant === 'directory') fs.mkdirSync(target);
      if (occupant === 'symlink') fs.symlinkSync(at(r, 'atlas', DEEP), target);
      if (occupant === 'hardlink-alias') fs.linkSync(at(r, 'atlas', DEEP), target);
      const files = atlas(r);
      assert.deepEqual(pull(r, moved(tree)), { [DEST]: 'occupied' });
      assert.deepEqual(atlas(r), files, 'equal bytes, aliases and hard links are occupants, not delivery');
      assert.deepEqual(baseline(r), tree);
      assert.equal(journals(r).length, 0);
    });
  }
  for (const alias of ['B.md', 'b.MD', 'hardlink']) {
    group(`case-only self-overlap admits only its own source: coexisting ${alias} alias stops without touching either`, () => {
      const r = fixture(), tree = baseline(r);
      if (alias === 'hardlink') fs.linkSync(at(r, 'atlas/Beta/b.md'), at(r, 'atlas/Beta/B.md'));
      else fs.writeFileSync(at(r, 'atlas/Beta', alias), 'beta-b');
      const files = atlas(r);
      assert.deepEqual(pull(r, move(tree, 'b', 'beta', 'B.md')), { 'Beta/B.md': 'pending-local' });
      assert.deepEqual(atlas(r), files);
      assert.deepEqual(baseline(r), tree);
      assert.equal(journals(r).length, 0);
    });
  }
  for (const kind of ['unknown', 'conflict', 'accepted']) {
    group(`${kind} edit request for the moved ID fences the move with exact record, outcome and bytes; a disjoint move installs`, () => {
      const r = fixture(), tree = baseline(r);
      fs.writeFileSync(at(r, 'atlas', DEEP), 'local-deep');
      const [id] = freeze(r).frozen, [box] = boxes(r);
      if (kind !== 'unknown') save(at(state(r), 'outcomes'), `${id}.json`, { kind, reason: 'test', generation: 11 });
      const requestBytes = read(r, `state/outbox/${id}.json`);
      const outcomeBytes = kind === 'unknown' ? null : read(r, `state/outcomes/${id}.json`);
      const next = move(moved(tree), 'g', 'gamma', 'G.md');
      assert.deepEqual(pull(r, next), { [DEST]: 'fenced', 'Gamma/G.md': 'completed' });
      assert.equal(read(r, `atlas/${DEEP}`), 'local-deep');
      assert(!exists(r, `atlas/${DEST}`));
      assert.equal(read(r, `state/objects/${hash('local-deep')}`), 'local-deep');
      assert.equal(read(r, `state/outbox/${id}.json`), requestBytes);
      assert.equal(kind === 'unknown' ? null : read(r, `state/outcomes/${id}.json`), outcomeBytes);
      assert.deepEqual(boxes(r), [box]);
      assert.deepEqual([baseline(r).deep, baseline(r).g], [tree.deep, next.g]);
      assert.deepEqual(freeze(r), idle, 'no duplicate candidate or false deletion');
    });
  }
  for (const side of ['source', 'destination']) {
    group(`a different ID's queued before/after claim on the ${side} path fences the move; a disjoint move installs`, () => {
      const r = fixture(), tree = baseline(r);
      const claim = side === 'destination' ? { ...tree.b, name: 'MOVED.md' } : { ...tree.a, parent: 'sub', name: 'DEEP.md' };
      const record = { request: { id: 'claims', operations: [{ op: 'edit', entry: 'a', expected: 0, hash: tree.a.hash }] },
        owners: ['alpha'], before: { a: tree.a }, after: { a: tree.a, claim }, structure: [] };
      save(at(state(r), 'outbox'), 'claims.json', record);
      const next = move(moved(tree), 'g', 'gamma', 'G.md');
      assert.deepEqual(pull(r, next), { [DEST]: 'fenced', 'Gamma/G.md': 'completed' });
      assert.equal(read(r, `atlas/${DEEP}`), 'deep');
      assert.deepEqual(baseline(r).deep, tree.deep);
      assert.deepEqual(boxes(r), [record]);
    });
  }
  for (const owner of ['alpha', 'beta']) {
    group(`structural queued request on the ${owner === 'alpha' ? 'source' : 'destination'} owner fences the coupled move component`, () => {
      const r = fixture(), tree = baseline(r);
      const record = { request: { id: 'q', operations: [{ op: 'create', entry: 'x' }] }, owners: [owner], before: {}, after: {},
        structure: ['create:x'] };
      save(at(state(r), 'outbox'), 'q.json', record);
      assert.deepEqual(pull(r, move(moved(tree), 'g', 'gamma', 'G.md')), { 'alpha,beta': 'fenced', 'Gamma/G.md': 'completed' });
      assert.deepEqual(baseline(r).deep, tree.deep);
      assert.equal(read(r, `atlas/${DEEP}`), 'deep');
      assert.deepEqual(boxes(r), [record]);
    });
  }
  for (const kind of ['move-edit', 'place-skip', 'no-place-advance', 'kind-change', 'extra-field', 'new-parent', 'moved-source-parent',
    'deleted-source-parent', 'changed-root', 'swap', 'chain', 'delete-reuse', 'create-at-source', 'move-into-vacated-source', 'resurrection', 'directory-move']) {
    group(`${kind}: stays one conservative whole-owner component, never a partially acknowledged file move`, () => {
      const r = fixture();
      let tree = baseline(r);
      if (kind === 'resurrection') {
        tree = { ...tree, dead: { ...tree.deep, name: 'dead.md', deleted: true, place: 1 } };
        save(state(r), 'baseline.json', { ...load(state(r), 'baseline.json'), tree });
      }
      let next = moved(tree), label = 'alpha,beta';
      if (kind === 'move-edit') next.deep = { ...next.deep, content: 1, hash: store(hub(r), 'edited') };
      if (kind === 'place-skip') next.deep = { ...next.deep, place: 2 };
      if (kind === 'no-place-advance') next.deep = { ...next.deep, place: 0 };
      if (kind === 'kind-change') next.deep = { ...next.deep, kind: 'dir', hash: null };
      if (kind === 'extra-field') next.deep = { ...next.deep, extra: 1 };
      if (kind === 'new-parent') {
        next.fresh = { parent: 'beta', name: 'Fresh', kind: 'dir', content: 0, place: 0, hash: null, deleted: false };
        next.deep = { ...next.deep, parent: 'fresh' };
      }
      if (kind === 'moved-source-parent') next = move(move(tree, 'sub', 'beta', 'Sub'), 'deep', 'alpha', 'deep.md');
      if (kind === 'deleted-source-parent') next = remove(next, 'sub');
      // Root is never a changed component entry, so only the move's own ancestry check (root included) sees it.
      if (kind === 'changed-root') next.root = { ...tree.root, place: 1 };
      if (kind === 'swap') {
        next = { ...tree, b: { ...tree.b, name: 'twin.md', place: 1 }, twin: { ...tree.twin, name: 'b.md', place: 1 } };
        label = 'beta';
      }
      if (kind === 'chain') { next = move(move(tree, 'a', 'alpha', 'z.md'), 'deep', 'alpha', 'a.md'); label = 'alpha'; }
      if (kind === 'delete-reuse') next = move(remove(tree, 'b'), 'deep', 'beta', 'b.md');
      if (kind === 'create-at-source') next = create(r, next, 'fresh', 'sub', 'DEEP.md', 'replacement');
      if (kind === 'move-into-vacated-source') next = move(next, 'twin', 'sub', 'deep.md');
      if (kind === 'resurrection') { next = { ...tree, dead: { ...tree.dead, parent: 'beta', deleted: false, place: 2 } }; label = 'beta'; }
      if (kind === 'directory-move') next = move(tree, 'sub', 'beta', 'Sub');
      fs.writeFileSync(at(r, 'atlas/Alpha/untracked'), 'untracked');
      fs.writeFileSync(at(r, 'atlas/Beta/untracked'), 'untracked');
      const files = atlas(r);
      assert.deepEqual(pull(r, next), { [label]: 'pending-local' }, 'not split into an isolated file move');
      assert.deepEqual(atlas(r), files);
      assert.deepEqual(baseline(r), tree);
      assert.equal(journals(r).length, 0);
      if (['swap', 'chain', 'delete-reuse', 'create-at-source', 'move-into-vacated-source'].includes(kind)) {
        fs.unlinkSync(at(r, 'atlas/Alpha/untracked'));
        fs.unlinkSync(at(r, 'atlas/Beta/untracked'));
        assert.deepEqual(pull(r, next), { [label]: 'completed' });
        assert(!('file' in journals(r)[0]), 'cross-ID endpoint overlap is delivered as one coupled whole-owner operation');
        assert.deepEqual(baseline(r), next);
      }
    });
  }
  for (const [variant, id, name, from, to] of [['cross-owner', 'deep', 'moved.md', DEEP, DEST], ['case-only', 'b', 'B.md', 'Beta/b.md', 'Beta/B.md']]) {
    for (const phase of ['staged', 'planned', 'held-one', 'held', 'published-one', 'published', 'baseline', 'complete']) {
      group(`${variant} ${phase}: fresh-process SIGKILL recovers one move; replay leaves later source recreation, destination save and deletion`, () => {
        const r = fixture(), tree = baseline(r), next = move(tree, id, 'beta', name), original = ino(r, from);
        const bytes = read(r, `atlas/${from}`), others = without(atlas(r), [from]);
        crash(r, next, phase);
        assert.deepEqual(baseline(r), ['baseline', 'complete'].includes(phase) ? next : tree);
        assert.deepEqual(pull(r, next), phase === 'complete' ? {} : { [to]: 'completed' });
        assert.deepEqual(without(atlas(r), [to]), others);
        assert.equal(read(r, `atlas/${to}`), bytes);
        assert.equal(fs.lstatSync(heldOf(r, to)).ino, original);
        assert.deepEqual(baseline(r), next);
        assert.deepEqual(journals(r).map((j) => j.phase), ['complete'], 'orphan stage is not a duplicate durable journal');
        assert.deepEqual(Object.values(collect(r)), ['unchanged']);
        fs.writeFileSync(at(r, 'atlas', from), bytes);
        assert.deepEqual(pull(r, next), {}); assert.equal(read(r, `atlas/${from}`), bytes);
        fs.writeFileSync(at(r, 'atlas', to), 'later-save');
        assert.deepEqual(pull(r, next), {}); assert.equal(read(r, `atlas/${to}`), 'later-save');
        fs.unlinkSync(at(r, 'atlas', to));
        assert.deepEqual(pull(r, next), {}); assert(!exists(r, `atlas/${to}`));
        assert.equal(read(r, `atlas/${from}`), bytes, 'a later source recreation is never taken');
        assert.equal(fs.readFileSync(heldOf(r, to), 'utf8'), bytes);
      });
    }
  }
  for (const [variant, id, name, from, to, recreations] of [
    ['cross-owner', 'deep', 'moved.md', DEEP, DEST, ['Alpha/Sub/deep.md', 'Alpha/Sub/DEEP.md']],
    ['case-only', 'b', 'B.md', 'Beta/b.md', 'Beta/B.md', ['Beta/b.md', 'Beta/b.MD']]]) {
    for (const phase of ['held-one', 'held', 'published-one', 'published']) {
      for (const rel of recreations) {
        group(`${variant} ${phase}: ${rel} recreated after displacement survives and stops acknowledgement; clearing resumes the same inode`, () => {
          const r = fixture(), tree = baseline(r), next = move(tree, id, 'beta', name), original = ino(r, from), bytes = read(r, `atlas/${from}`);
          crash(r, next, phase);
          fs.writeFileSync(at(r, 'atlas', rel), bytes);
          const n = ino(r, rel);
          assert.deepEqual(pull(r, next), { [to]: 'occupied' });
          assert.deepEqual(pull(r, next), { [to]: 'occupied' });
          assert.equal(ino(r, rel), n);
          assert.equal(read(r, `atlas/${rel}`), bytes);
          assert.deepEqual(baseline(r), tree, 'a recreated source or alias stops delivery even with equal bytes');
          assert.deepEqual(journals(r).map((j) => j.phase), [phase === 'published' ? 'published' : 'held']);
          assert.equal(fs.lstatSync(heldOf(r, to)).ino, original, 'no second source occupant is taken');
          fs.unlinkSync(at(r, 'atlas', rel));
          assert.deepEqual(pull(r, next), { [to]: 'completed' });
          assert.deepEqual(baseline(r), next);
          assert.equal(read(r, `atlas/${to}`), bytes);
        });
      }
    }
  }
  for (const how of ['dirty-before-hold', 'dirty-after-planned', 'replaced-after-planned', 'destination-after-planned', 'alias-after-planned']) {
    group(`${how}: divergence before displacement durably cancels the move without moving anything`, () => {
      const r = fixture(), tree = baseline(r), next = moved(tree);
      if (how === 'dirty-before-hold') assert.deepEqual(pull(r, next, how), { [DEST]: 'changed-tree' });
      else {
        crash(r, next, 'planned');
        if (how === 'dirty-after-planned') fs.writeFileSync(at(r, 'atlas', DEEP), 'deep!');
        if (how === 'replaced-after-planned') { fs.renameSync(at(r, 'atlas', DEEP), at(r, 'moved-original')); fs.writeFileSync(at(r, 'atlas', DEEP), 'deep'); }
        if (how === 'destination-after-planned') fs.writeFileSync(at(r, 'atlas', DEST), 'occupant');
        if (how === 'alias-after-planned') fs.writeFileSync(at(r, 'atlas/Beta/MOVED.md'), 'deep');
        assert.deepEqual(pull(r, next), { [DEST]: how.startsWith('dirty') || how.startsWith('replaced') ? 'changed-tree' : 'occupied' });
      }
      const files = atlas(r);
      assert.deepEqual(journals(r).map((j) => j.phase), ['cancelled']);
      assert.deepEqual(fs.readdirSync(path.dirname(heldOf(r, DEST))), [], 'nothing displaced');
      assert.deepEqual(baseline(r), tree);
      // The cancelled plan releases both owners: the next scan freezes the divergence instead of reporting a reservation.
      assert.deepEqual(freeze(r).stopped, {});
      if (how === 'replaced-after-planned') {
        // No permanent identity index: a fresh plan reviews current matching bytes and retains that inode instead.
        const replacement = ino(r, DEEP);
        assert.deepEqual(pull(r, next), { [DEST]: 'completed' });
        assert.equal(fs.lstatSync(heldOf(r, DEST)).ino, replacement);
        assert.equal(read(r, 'moved-original'), 'deep');
      } else {
        assert.equal(boxes(r).length, 1);
        // The frozen local edit fences its ID; a frozen local create at the destination fences both coupled owners.
        assert.deepEqual(pull(r, next), how.startsWith('dirty') ? { [DEST]: 'fenced' } : { 'alpha,beta': 'fenced' });
        assert.deepEqual(atlas(r), files);
        assert.equal(journals(r).length, 1);
      }
    });
  }
  group('destination occupied at publication: native no-clobber refuses it; the operation stays pinned and resumes once clear', () => {
    const r = fixture(), tree = baseline(r), next = moved(tree), original = ino(r, DEEP);
    assert.deepEqual(pull(r, next, 'occupy-at-publish'), { [DEST]: 'occupied' });
    assert.deepEqual(pull(r, next), { [DEST]: 'occupied' });
    assert.equal(read(r, `atlas/${DEST}`), 'occupant');
    assert(!exists(r, `atlas/${DEEP}`));
    assert.deepEqual(journals(r).map((j) => j.phase), ['held']);
    assert.equal(fs.lstatSync(heldOf(r, DEST)).ino, original);
    assert.deepEqual(baseline(r), tree);
    assert.deepEqual(freeze(r).stopped, { alpha: 'journal-reserved', beta: 'journal-reserved' });
    fs.unlinkSync(at(r, 'atlas', DEST));
    assert.deepEqual(pull(r, next), { [DEST]: 'completed' });
    assert.equal(read(r, `atlas/${DEST}`), 'deep');
    assert.deepEqual(baseline(r), next);
  });
  for (const how of ['equal-bytes-before-publish', 'missing-staged', 'replaced-after-publish']) {
    group(`${how}: publication recovery recognizes only this journal's staged inode, never equal bytes`, () => {
      const r = fixture(), tree = baseline(r), next = moved(tree);
      crash(r, next, how === 'replaced-after-publish' ? 'published-one' : 'held');
      if (how === 'equal-bytes-before-publish') fs.writeFileSync(at(r, 'atlas', DEST), 'deep');
      if (how === 'missing-staged') fs.unlinkSync(at(stagedOf(r, DEST), 'moved.md'));
      // Keep the published inode alive elsewhere so the equal-byte replacement cannot reuse its inode number.
      if (how === 'replaced-after-publish') { fs.renameSync(at(r, 'atlas', DEST), at(r, 'published')); fs.writeFileSync(at(r, 'atlas', DEST), 'deep'); }
      const files = atlas(r);
      assert.deepEqual(pull(r, next), { [DEST]: how === 'equal-bytes-before-publish' ? 'occupied' : 'missing-staged-review' });
      assert.deepEqual(atlas(r), files);
      assert.deepEqual(baseline(r), tree);
      assert.deepEqual(journals(r).map((j) => j.phase), ['held']);
    });
  }
  for (const phase of ['held', 'published-one', 'published']) {
    for (const change of ['write', 'missing', 'replaced']) {
      group(`${phase}: ${change} held original before acknowledgement pins the move and its evidence`, () => {
        const r = fixture(), tree = baseline(r), next = moved(tree);
        const fd = fs.openSync(at(r, 'atlas', DEEP), 'r+');
        try {
          crash(r, next, phase);
          const h = heldOf(r, DEST);
          if (change === 'write') { fs.writeSync(fd, 'L', 0, 'utf8'); fs.fsyncSync(fd); }
          if (change !== 'write') fs.renameSync(h, at(r, 'evidence'));
          if (change === 'replaced') fs.writeFileSync(h, 'deep');
          const reason = change === 'replaced' && phase !== 'published' ? 'held-identity-review' : 'changed-held-review';
          assert.deepEqual(pull(r, next), { [DEST]: reason });
          assert.deepEqual(baseline(r), tree);
          assert(!exists(r, `atlas/${DEEP}`), 'nothing is fabricated at the source');
          assert.equal(exists(r, `atlas/${DEST}`), phase !== 'held', 'publication only if it happened before the change');
          assert.deepEqual(journals(r).map((j) => j.phase), [phase === 'published' ? 'published' : 'held']);
          if (change === 'write') assert.equal(fs.readFileSync(h, 'utf8'), 'Leep');
          if (change === 'replaced') assert.equal(fs.readFileSync(h, 'utf8'), 'deep');
        } finally { fs.closeSync(fd); }
      });
    }
  }
  group('late write through a retained descriptor is captured once at the pre-install content version under the known ID', () => {
    const r = fixture(), next = moved(baseline(r));
    const fd = fs.openSync(at(r, 'atlas', DEEP), 'r+');
    try {
      assert.deepEqual(pull(r, next), { [DEST]: 'completed' });
      fs.ftruncateSync(fd, 0); fs.writeSync(fd, 'late', 0, 'utf8'); fs.fsyncSync(fd);
      assert(!exists(r, `atlas/${DEEP}`), 'a late write does not resurrect the source');
      assert.equal(read(r, `atlas/${DEST}`), 'deep', 'the published destination is not an alias of held bytes');
      const [j] = journals(r);
      assert.deepEqual(collect(r), { [j.id]: 'captured' });
      assert.deepEqual(requests(r), [{ id: `${j.id}:deep:${hash('late').slice(0, 16)}`,
        operations: [{ op: 'edit', entry: 'deep', expected: 0, hash: hash('late') }] }]);
      assert.equal(read(r, `state/captures/${hash('late')}`), 'late');
      assert.deepEqual(collect(r), { [j.id]: 'captured' });
      assert.equal(requests(r).length, 1, 'stable capture identity');
      assert.deepEqual(pull(r, next), {});
      assert.deepEqual(freeze(r), idle, 'held late write is neither live content nor a resurrection');
    } finally { fs.closeSync(fd); }
  });
  for (const change of ['missing', 'replaced']) {
    group(`${change} held original after completion stays explicit review, not a fabricated capture`, () => {
      const r = fixture(), next = moved(baseline(r));
      assert.deepEqual(pull(r, next), { [DEST]: 'completed' });
      const h = heldOf(r, DEST);
      fs.renameSync(h, at(r, 'evidence'));
      if (change === 'replaced') fs.writeFileSync(h, 'other');
      assert.deepEqual(Object.values(collect(r)), ['held-review']);
      assert.deepEqual(requests(r), []);
    });
  }
  for (const phase of ['before-plan', 'planned', 'held', 'published']) {
    for (const [side, dir] of [['source', 'Alpha/Sub'], ['destination', 'Beta']]) {
      for (const issue of ['missing', 'symlink', 'alias', phase === 'before-plan' ? 'file' : 'replaced']) {
        group(`${phase} ${side} ancestry ${issue}: no-follow identity/alias guard refuses displacement and acknowledgement, restores safely`, () => {
          const r = fixture(), tree = baseline(r), next = moved(tree);
          if (phase !== 'before-plan') crash(r, next, phase);
          const alias = at(r, 'atlas', dir.replace(/[^/]+$/, (part) => part.toUpperCase()));
          if (issue === 'alias') fs.mkdirSync(alias);
          else {
            fs.renameSync(at(r, 'atlas', dir), at(r, 'original'));
            if (issue === 'symlink') fs.symlinkSync(at(r, 'original'), at(r, 'atlas', dir));
            if (issue === 'replaced') fs.mkdirSync(at(r, 'atlas', dir));
            if (issue === 'file') fs.writeFileSync(at(r, 'atlas', dir), 'occupant');
          }
          assert.deepEqual(pull(r, next), { [DEST]: 'ancestor-review' });
          assert.deepEqual(baseline(r), tree);
          assert.deepEqual(journals(r).map((j) => j.phase), phase === 'before-plan' ? [] : [phase === 'planned' ? 'cancelled' : phase]);
          if (issue === 'alias') fs.rmdirSync(alias);
          else {
            if (issue !== 'missing') fs.rmSync(at(r, 'atlas', dir), { recursive: true });
            fs.renameSync(at(r, 'original'), at(r, 'atlas', dir));
          }
          assert.deepEqual(pull(r, next), { [DEST]: 'completed' });
          assert(!exists(r, `atlas/${DEEP}`));
          assert.equal(read(r, `atlas/${DEST}`), 'deep');
          assert.deepEqual(baseline(r), next);
        });
      }
    }
  }
  for (const phase of ['planned', 'held', 'published']) {
    for (const ancestor of ['sub', 'beta']) {
      group(`${phase}: original ${ancestor === 'sub' ? 'source' : 'destination'} logical ancestor is pinned, not refreshed on recovery`, () => {
        const r = fixture(), tree = baseline(r), next = moved(tree);
        crash(r, next, phase);
        const saved = load(state(r), 'baseline.json');
        save(state(r), 'baseline.json', { ...saved, tree: { ...tree, [ancestor]: { ...tree[ancestor], place: 1 } } });
        assert.deepEqual(pull(r, next), { [DEST]: 'baseline-review', 'alpha,beta': 'fenced' });
        assert.deepEqual(baseline(r).deep, tree.deep);
        assert.deepEqual(journals(r)[0].ancestors[ancestor], tree[ancestor]);
        save(state(r), 'baseline.json', saved);
        assert.deepEqual(pull(r, next), { [DEST]: 'completed' });
      });
    }
  }
  for (const problem of ['baseline-missing', 'baseline-changed', 'destination-namespace', 'source-namespace', 'root-missing',
    'root-replaced', 'config-missing', 'config-changed']) {
    group(`${problem}: displaced source plus published destination is not acknowledged as delivery`, () => {
      const r = fixture(), tree = baseline(r), next = moved(tree);
      crash(r, next, 'published');
      const saved = load(state(r), 'baseline.json');
      if (problem === 'baseline-missing') fs.unlinkSync(at(state(r), 'baseline.json'));
      if (problem === 'baseline-changed') save(state(r), 'baseline.json', { ...saved, tree: { ...tree, deep: { ...tree.deep, content: 5 } } });
      // Even a physically absent baseline-owned name at either endpoint is not free.
      if (problem === 'destination-namespace') save(state(r), 'baseline.json', { ...saved, tree: { ...tree, other: { ...tree.b, name: 'MOVED.md' } } });
      if (problem === 'source-namespace') save(state(r), 'baseline.json', { ...saved, tree: { ...tree, other: { ...tree.a, parent: 'sub', name: 'DEEP.md' } } });
      if (problem.startsWith('root-')) {
        fs.renameSync(at(r, 'atlas'), at(r, 'original'));
        if (problem === 'root-replaced') fs.mkdirSync(at(r, 'atlas'));
      }
      if (problem === 'config-missing') fs.unlinkSync(at(state(r), 'config.json'));
      if (problem === 'config-changed') fs.writeFileSync(at(state(r), 'config.json'), '{}');
      const expected = ['baseline-changed', 'destination-namespace', 'source-namespace'].includes(problem)
        ? { [DEST]: 'baseline-review', 'alpha,beta': 'fenced' } : { '*': `${problem.split('-')[0]}-review` };
      assert.deepEqual(pull(r, next), expected);
      assert.deepEqual(journals(r).map((j) => j.phase), ['published']);
      assert.equal(fs.readFileSync(heldOf(r, DEST), 'utf8'), 'deep');
      if (problem === 'baseline-missing') assert(!fs.existsSync(at(state(r), 'baseline.json')), 'journal does not reconstruct a lost baseline');
      else assert.notDeepEqual(baseline(r).deep, next.deep);
    });
  }
  group('unfinished move reserves both endpoints across IDs and its identity; disjoint files in both owners progress', () => {
    const r = fixture(), tree = baseline(r), next = moved(tree);
    crash(r, next, 'held');
    fs.writeFileSync(at(r, 'atlas', DEEP), 'recreated');
    assert.deepEqual(pull(r, next), { [DEST]: 'occupied' });
    const original = structuredClone(journals(r)[0]);
    assert.deepEqual(pull(r, create(r, tree, 'other', 'beta', 'MOVED.md', 'other')), { [DEST]: 'occupied', 'Beta/MOVED.md': 'fenced' });
    assert.deepEqual(pull(r, edit(r, tree, 'deep', 'later-edit')), { [DEST]: 'occupied', [DEEP]: 'fenced' });
    assert.deepEqual(pull(r, create(r, next, 'other', 'sub', 'DEEP.md', 'other')), { [DEST]: 'occupied', 'alpha,beta': 'fenced' });
    assert.deepEqual(pull(r, move(next, 'twin', 'sub', 'deep.md')), { [DEST]: 'occupied', 'alpha,beta': 'fenced' });
    assert.equal(journals(r).length, 1, 'no different ID or later intent starts new work on either endpoint');
    const later = edit(r, edit(r, create(r, next, 'disjoint', 'sub', 'other.md', 'other'), 'a', 'alpha-2'), 'b', 'beta-2');
    assert.deepEqual(pull(r, later), { [DEST]: 'occupied', 'Alpha/Sub/other.md': 'completed', 'Alpha/a.md': 'completed', 'Beta/b.md': 'completed' });
    assert.deepEqual(journals(r).find((j) => j.file === 'deep'), original);
    assert.equal(read(r, `atlas/${DEEP}`), 'recreated');
    assert.deepEqual([exists(r, 'atlas/Beta/MOVED.md'), exists(r, 'atlas/Alpha/Sub/DEEP.md')], [false, false]);
    assert.deepEqual([baseline(r).deep, baseline(r).other], [tree.deep, undefined]);
  });
  for (const phase of ['held-one', 'held', 'published-one', 'published']) {
    group(`${phase}: real scan reserves both owners during a move; a later file at the old source is a conditional fresh creation`, () => {
      const r = fixture(), next = moved(baseline(r));
      crash(r, next, phase);
      assert.deepEqual(freeze(r), { frozen: [], stopped: { alpha: 'journal-reserved', beta: 'journal-reserved' } });
      assert.equal(boxes(r).length, 0, 'displaced absence and publication are not an outgoing deletion or creation');
      assert.deepEqual(pull(r, next), { [DEST]: 'completed' });
      assert.deepEqual(freeze(r), idle, 'a delivered move is neither an outgoing delete nor create');
      fs.writeFileSync(at(r, 'atlas', DEEP), 'recreated-local');
      fs.writeFileSync(at(r, 'atlas', DEST), 'dest-local');
      assert.equal(freeze(r).frozen.length, 2);
      const ops = boxes(r).flatMap((b) => b.request.operations);
      const created = ops.find((o) => o.op === 'create');
      assert.deepEqual([created.parent, created.name, created.hash], ['sub', 'deep.md', hash('recreated-local')]);
      assert.notEqual(created.entry, 'deep', 'a local recreation gets a fresh identity, not resurrection');
      assert.deepEqual(ops.find((o) => o.op === 'edit'), { op: 'edit', entry: 'deep', expected: 0, hash: hash('dest-local') });
    });
  }
  group('after baseline merge but before receipt: source recreation and destination save/delete/replacement survive recovery', () => {
    for (const variant of ['cross-owner', 'case-only']) for (const change of ['save', 'delete', 'replace']) {
      const r = fixture(), tree = baseline(r), id = variant === 'case-only' ? 'b' : 'deep';
      const from = variant === 'case-only' ? 'Beta/b.md' : DEEP, to = variant === 'case-only' ? 'Beta/B.md' : DEST;
      const next = move(tree, id, 'beta', path.basename(to));
      crash(r, next, 'baseline');
      assert.deepEqual(baseline(r), next);
      assert.equal(opOf(r, to).phase, 'published', 'completion receipt has not been recorded');
      fs.writeFileSync(at(r, 'atlas', from), 'recreated-after-merge');
      if (change === 'save') fs.writeFileSync(at(r, 'atlas', to), 'saved-after-merge');
      if (change === 'delete') fs.unlinkSync(at(r, 'atlas', to));
      if (change === 'replace') {
        fs.renameSync(at(r, 'atlas', to), at(r, 'old-publication'));
        fs.writeFileSync(at(r, 'atlas', to), 'replaced-after-merge');
      }
      const files = atlas(r), retained = fs.readFileSync(heldOf(r, to));
      assert.deepEqual(pull(r, next), { [to]: 'completed' });
      assert.deepEqual(atlas(r), files, `${variant}/${change}: receipt recovery must not replay filesystem work`);
      assert.deepEqual(fs.readFileSync(heldOf(r, to)), retained);
      assert.equal(opOf(r, to).phase, 'complete');
      assert.deepEqual(pull(r, next), {});
      assert.deepEqual(atlas(r), files);
    }
  });
  group('a changed hub snapshot during recovery cannot rewrite captured move intent', () => {
    const r = fixture(), tree = baseline(r), next = moved(tree);
    crash(r, next, 'held');
    crash(r, move(tree, 'deep', 'gamma', 'later.md'), 'baseline');
    assert.deepEqual(baseline(r).deep, next.deep);
    assert.deepEqual(journals(r).map((j) => j.after), [{ deep: next.deep }]);
    assert.equal(read(r, `atlas/${DEST}`), 'deep');
    assert(!exists(r, 'atlas/Gamma/later.md'));
  });
  group('SIGKILL inside native displacement before parent fsync: recovery flushes source parent, held, destination and staging', () => {
    const r = fixture(), tree = baseline(r), next = moved(tree), original = ino(r, DEEP);
    assert.equal(py(interrupt, r, next).signal, 'SIGKILL');
    assert(!exists(r, `atlas/${DEEP}`));
    assert.equal(fs.lstatSync(heldOf(r, DEST)).ino, original);
    assert.equal(journals(r)[0].phase, 'planned');
    const recovered = py(flushes, r, next);
    assert.equal(recovered.status, 0, recovered.stderr);
    const { result, seen } = JSON.parse(recovered.stdout);
    assert.deepEqual(result, { [DEST]: 'completed' });
    for (const dir of [at(r, 'atlas/Alpha/Sub'), at(r, 'atlas/Beta'), path.dirname(heldOf(r, DEST)), stagedOf(r, DEST)]) {
      const s = fs.statSync(dir, { bigint: true });
      assert(seen.includes(`${s.dev}:${s.ino}`), `${dir} flushed: ${seen}`);
    }
    assert.equal(fs.lstatSync(heldOf(r, DEST)).ino, original, 'recovery keeps the same retained inode');
    assert.deepEqual(baseline(r), next);
  });
  group('SIGKILL inside native publication before parent fsync: staged-inode recovery flushes both endpoints before acknowledgement', () => {
    const r = fixture(), tree = baseline(r), next = moved(tree);
    crash(r, next, 'held');
    assert.equal(py(interrupt, r, next).signal, 'SIGKILL');
    assert.equal(read(r, `atlas/${DEST}`), 'deep');
    assert.deepEqual([journals(r)[0].phase, baseline(r)], ['held', tree]);
    const recovered = py(flushes, r, next);
    assert.equal(recovered.status, 0, recovered.stderr);
    const { result, seen } = JSON.parse(recovered.stdout);
    assert.deepEqual(result, { [DEST]: 'completed' });
    for (const dir of [at(r, 'atlas/Alpha/Sub'), at(r, 'atlas/Beta'), path.dirname(heldOf(r, DEST)), stagedOf(r, DEST)]) {
      const s = fs.statSync(dir, { bigint: true });
      assert(seen.includes(`${s.dev}:${s.ino}`), `${dir} flushed: ${seen}`);
    }
    assert.deepEqual(baseline(r), next);
    assert.equal(journals(r).length, 1);
  });
  for (const issue of ['collision', 'cycle', 'malformed', 'bad-name']) {
    group(`${issue}: malformed or colliding incoming namespace cannot fabricate a move`, () => {
      const r = fixture(), tree = baseline(r), next = moved(tree), files = atlas(r);
      if (issue === 'collision') next.dup = { ...tree.b, name: 'MOVED.md' };
      if (issue === 'cycle') next.sub = { ...next.sub, parent: 'sub' };
      if (issue === 'malformed') delete next.deep.name;
      if (issue === 'bad-name') next.deep.name = '..';
      assert.deepEqual(pull(r, next), { collision: { 'alpha,beta': 'collision-review' }, 'bad-name': { 'alpha,beta': 'unsupported-name' } }[issue]
        ?? { '*': 'unsupported-tree' });
      assert.deepEqual(baseline(r), tree);
      assert.equal(journals(r).length, 0);
      assert.deepEqual(atlas(r), files);
    });
  }
  assert.deepEqual(failed, [], `${failed.length} failing group(s)`);
  console.log(`PASS ${groups} database-free file-move groups; synthetic hub, SIGKILL only, no Postgres, Mac or power-loss proof`);
} finally {
  for (const r of fixtures) fs.rmSync(r, { recursive: true, force: true });
}
