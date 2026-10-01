// THROWAWAY: database-free incoming regular-file creation checks; synthetic hub, serialized worker, SIGKILL only.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hash, store } from './hub-commit.mjs';
import { save, load } from './scan-fallback.mjs';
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
const journals = (r) => fs.readdirSync(at(state(r), 'ops')).filter((n) => exists(r, `state/ops/${n}/journal.json`))
  .map((n) => load(at(state(r), 'ops', n), 'journal.json'));
const boxes = (r) => fs.readdirSync(at(state(r), 'outbox')).filter((n) => n.endsWith('.json')).sort()
  .map((n) => load(at(state(r), 'outbox'), n));
function fixture() {
  const r = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-create-'));
  fixtures.push(r);
  for (const d of ['hub/objects', 'atlas/Alpha/Sub', 'atlas/Beta', 'state/ops', 'state/objects', 'state/captures',
    'state/held-requests', 'state/held-outcomes', 'state/outbox', 'state/outcomes', 'state/sent']) fs.mkdirSync(at(r, d), { recursive: true });
  const entry = (parent, name, kind, body) => ({ parent, name, kind, content: 0, place: 0,
    hash: body === undefined ? null : store(hub(r), body), deleted: false });
  const tree = { root: entry(null, '', 'dir'), alpha: entry('root', 'Alpha', 'dir'), sub: entry('alpha', 'Sub', 'dir'),
    a: entry('alpha', 'a.md', 'file', 'alpha-a'), deep: entry('sub', 'deep.md', 'file', 'deep'),
    beta: entry('root', 'Beta', 'dir'), b: entry('beta', 'b.md', 'file', 'beta-b') };
  for (const [rel, body] of [['Alpha/a.md', 'alpha-a'], ['Alpha/Sub/deep.md', 'deep'], ['Beta/b.md', 'beta-b']]) fs.writeFileSync(at(r, 'atlas', rel), body);
  const config = JSON.stringify({ threshold: 10 });
  fs.writeFileSync(at(state(r), 'config.json'), config);
  const s = fs.statSync(at(r, 'atlas'));
  save(state(r), 'baseline.json', { root: [s.dev, s.ino], policy: hash(config), generation: 10, tree });
  return r;
}
function create(r, tree, id = 'fresh', parent = 'sub', name = 'new.md', body = 'incoming') {
  return { ...tree, [id]: { parent, name, kind: 'file', content: 0, place: 0, hash: store(hub(r), body), deleted: false } };
}
function edit(r, tree, id, body) {
  return { ...tree, [id]: { ...tree[id], content: tree[id].content + 1, hash: store(hub(r), body) } };
}
const child = (r, tree, fault = '') => python('pull', r, { tree, objects: at(hub(r), 'objects') }, fault);
const pull = (r, tree, fault = '') => { const c = child(r, tree, fault); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
const crash = (r, tree, fault) => { const c = child(r, tree, fault); assert.equal(c.signal, 'SIGKILL', c.stderr + c.stdout); };
const collect = (r) => { const c = python('collect', r); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };

try {
  {
    const r = fixture(), tree = baseline(r), alpha = ino(r, 'Alpha'), sub = ino(r, 'Alpha/Sub'), a = ino(r, 'Alpha/a.md');
    const next = create(r, tree);
    pull(r, next);
    assert.equal(ino(r, 'Alpha'), alpha, 'creation must not replace its existing owner directory');
    assert.equal(ino(r, 'Alpha/Sub'), sub);
    assert.equal(ino(r, 'Alpha/a.md'), a);
    assert.equal(read(r, 'atlas/Alpha/Sub/new.md'), 'incoming');
    assert.deepEqual(baseline(r), next);
    pass('isolated creation preserves ancestor and sibling inodes');
  }
  {
    const r = fixture(), tree = baseline(r);
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'dirty');
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/untracked'), 'untracked');
    fs.mkdirSync(at(r, 'atlas/Alpha/.git')); fs.writeFileSync(at(r, 'atlas/Alpha/.git/config'), 'git');
    fs.symlinkSync(state(r), at(r, 'atlas/Alpha/link'));
    const kept = Object.fromEntries(['Alpha', 'Alpha/Sub', 'Alpha/a.md', 'Alpha/Sub/untracked', 'Alpha/.git', 'Alpha/.git/config', 'Alpha/link']
      .map((rel) => [rel, ino(r, rel)]));
    const binary = Buffer.from([0, 255, 3, 10]);
    let next = create(r, tree, 'fresh', 'sub', 'new.md', binary);
    next = create(r, next, 'top', 'root', 'empty', '');
    next = edit(r, next, 'deep', 'remote-deep');
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/deep.md': 'completed', 'Alpha/Sub/new.md': 'completed', empty: 'completed' });
    for (const [rel, n] of Object.entries(kept)) assert.equal(ino(r, rel), n, rel);
    assert.deepEqual(fs.readFileSync(at(r, 'atlas/Alpha/Sub/new.md')), binary);
    assert.equal(read(r, 'atlas/empty'), '');
    assert.equal(read(r, 'atlas/Alpha/a.md'), 'dirty');
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'remote-deep');
    assert.equal(read(r, 'atlas/Alpha/Sub/untracked'), 'untracked');
    assert.equal(read(r, 'atlas/Alpha/.git/config'), 'git');
    assert.deepEqual(baseline(r), next);
    assert.equal(load(state(r), 'baseline.json').generation, 10, 'delivery does not advance global coverage');
    for (const j of journals(r).filter((j) => j.file !== 'deep')) {
      assert.deepEqual([j.before, j.old, j.old_roots], [{}, {}, []]);
      assert.deepEqual(fs.readdirSync(at(state(r), 'ops', j.id, 'held')), []);
    }
    assert(Object.values(collect(r)).every((v) => v === 'unchanged'));
    assert.deepEqual(fs.readdirSync(at(state(r), 'held-requests')), [], 'creates invent no original revision');
    pass('nested binary and top-level empty creates coexist with a stationary edit and dirty/untracked/excluded/unsupported siblings');
  }
  for (const kind of ['unknown', 'conflict', 'accepted']) {
    const r = fixture(), tree = baseline(r);
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'local-a');
    const [id] = freeze(r).frozen, [box] = boxes(r);
    if (kind !== 'unknown') save(at(state(r), 'outcomes'), `${id}.json`, { kind, reason: 'test', generation: 11 });
    const requestBytes = read(r, `state/outbox/${id}.json`);
    const outcomeBytes = kind === 'unknown' ? null : read(r, `state/outcomes/${id}.json`);
    const next = create(r, edit(r, tree, 'a', 'remote-a'));
    assert.deepEqual(pull(r, next), { 'Alpha/a.md': 'fenced', 'Alpha/Sub/new.md': 'completed' });
    assert.equal(read(r, 'atlas/Alpha/a.md'), 'local-a');
    assert.equal(read(r, `state/objects/${hash('local-a')}`), 'local-a');
    assert.equal(read(r, `state/outbox/${id}.json`), requestBytes);
    assert.equal(kind === 'unknown' ? null : read(r, `state/outcomes/${id}.json`), outcomeBytes);
    assert.deepEqual(boxes(r), [box]);
    assert.deepEqual(baseline(r).a, tree.a);
    assert.deepEqual(freeze(r), { frozen: [], stopped: {} }, 'sibling create adds no duplicate local candidate');
    pass(`${kind} edit request keeps exact record, outcome, bytes and precondition while an unrelated creation installs`);
  }
  {
    const r = fixture(), tree = baseline(r), claimed = create(r, tree, 'claim', 'sub', 'claimed.md').claim;
    const record = { request: { id: 'claims', operations: [{ op: 'edit', entry: 'a', expected: 0, hash: tree.a.hash }] },
      owners: ['alpha'], before: { a: tree.a, beforeOnly: { ...claimed, name: 'before.md' } },
      after: { a: tree.a, afterOnly: { ...claimed, name: 'after.md' } }, structure: [] };
    save(at(state(r), 'outbox'), 'claims.json', record);
    let next = create(r, tree, 'differentBefore', 'sub', 'BEFORE.md');
    next = create(r, next, 'differentAfter', 'sub', 'after.md');
    next = create(r, next, 'beforeOnly', 'sub', 'other.md');
    next = create(r, next);
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/BEFORE.md': 'fenced', 'Alpha/Sub/after.md': 'fenced',
      'Alpha/Sub/new.md': 'completed', 'Alpha/Sub/other.md': 'fenced' });
    assert.deepEqual(boxes(r), [record]);
    assert.equal(journals(r).length, 1);
    pass('every explicit before/after identity and claimed case-fold path remains reserved, not merely operation IDs');
  }
  for (const type of ['structure', 'non-edit', 'ambiguous']) {
    const r = fixture(), tree = baseline(r);
    const record = { request: { id: 'q', operations: [{ op: type === 'non-edit' ? 'delete' : 'edit', entry: type === 'ambiguous' ? 'missing' : 'a' }] },
      owners: ['alpha'], before: {}, after: {}, structure: type === 'structure' ? ['delete:a'] : [] };
    save(at(state(r), 'outbox'), 'q.json', record);
    assert.deepEqual(pull(r, create(r, tree)), { alpha: 'fenced' });
    assert.deepEqual(baseline(r), tree);
    assert.deepEqual(boxes(r), [record]);
    assert.equal(journals(r).length, 0);
    pass(`${type} queued request conservatively fences the whole owner`);
  }
  for (const kind of ['equal-file', 'different-file', 'directory', 'symlink', 'alias']) {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    const rel = `Alpha/Sub/${kind === 'alias' ? 'NEW.md' : 'new.md'}`, dest = at(r, 'atlas', rel);
    if (kind === 'directory') fs.mkdirSync(dest);
    else if (kind === 'symlink') { fs.writeFileSync(at(r, 'outside'), 'outside'); fs.symlinkSync(at(r, 'outside'), dest); }
    else fs.writeFileSync(dest, kind === 'equal-file' ? 'incoming' : 'occupant');
    const n = ino(r, rel);
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'occupied' });
    assert.equal(ino(r, rel), n);
    assert.deepEqual(baseline(r), tree);
    assert.equal(journals(r).length, 0);
    if (kind === 'directory') assert.deepEqual(fs.readdirSync(dest), []);
    else assert.equal(fs.readFileSync(dest, 'utf8'), kind === 'equal-file' ? 'incoming' : kind === 'symlink' ? 'outside' : 'occupant');
    fs.rmSync(dest, { recursive: true });
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'completed' });
    pass(`${kind}: existing occupant is not replaced or adopted, even with equal bytes; cleared absence permits create`);
  }
  {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    assert.deepEqual(pull(r, next, 'occupy-at-publish'), { 'Alpha/Sub/new.md': 'occupied' });
    const n = ino(r, 'Alpha/Sub/new.md');
    assert.equal(read(r, 'atlas/Alpha/Sub/new.md'), 'occupant');
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'occupied' });
    assert.equal(ino(r, 'Alpha/Sub/new.md'), n);
    assert.deepEqual(baseline(r), tree);
    assert.equal(journals(r).length, 1);
    fs.unlinkSync(at(r, 'atlas/Alpha/Sub/new.md'));
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'completed' });
    assert.deepEqual(Object.values(collect(r)), ['unchanged']);
    pass('late occupant injected at native exclusive publication survives; one empty-held journal recovers after clear');
  }
  for (const phase of ['staged', 'planned', 'held', 'published-one', 'published', 'baseline', 'complete']) {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    const keep = ['Alpha', 'Alpha/Sub', 'Alpha/a.md', 'Alpha/Sub/deep.md'].map((rel) => ino(r, rel));
    crash(r, next, phase);
    assert.deepEqual(baseline(r), ['baseline', 'complete'].includes(phase) ? next : tree);
    assert.deepEqual(pull(r, next), phase === 'complete' ? {} : { 'Alpha/Sub/new.md': 'completed' });
    assert.equal(read(r, 'atlas/Alpha/Sub/new.md'), 'incoming');
    assert.deepEqual(['Alpha', 'Alpha/Sub', 'Alpha/a.md', 'Alpha/Sub/deep.md'].map((rel) => ino(r, rel)), keep);
    assert.deepEqual(baseline(r), next);
    assert.equal(journals(r).length, 1, 'orphan stage is not a duplicate durable journal');
    assert.equal(journals(r)[0].phase, 'complete');
    assert.deepEqual(Object.values(collect(r)), ['unchanged']);
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/new.md'), 'later-save');
    assert.deepEqual(pull(r, next), {}); assert.equal(read(r, 'atlas/Alpha/Sub/new.md'), 'later-save');
    fs.unlinkSync(at(r, 'atlas/Alpha/Sub/new.md'));
    assert.deepEqual(pull(r, next), {}); assert(!exists(r, 'atlas/Alpha/Sub/new.md'));
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/new.md'), 'recreated');
    assert.deepEqual(pull(r, next), {}); assert.equal(read(r, 'atlas/Alpha/Sub/new.md'), 'recreated');
    pass(`${phase}: fresh-process SIGKILL recovers one creation; completed replay preserves later save, deletion and recreation`);
  }
  for (const change of ['save', 'delete', 'recreate']) {
    const r = fixture(), next = create(r, baseline(r));
    crash(r, next, 'baseline');
    if (change !== 'save') fs.unlinkSync(at(r, 'atlas/Alpha/Sub/new.md'));
    if (change !== 'delete') fs.writeFileSync(at(r, 'atlas/Alpha/Sub/new.md'), change);
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'completed' });
    if (change === 'delete') assert(!exists(r, 'atlas/Alpha/Sub/new.md'));
    else assert.equal(read(r, 'atlas/Alpha/Sub/new.md'), change);
    assert.equal(journals(r)[0].phase, 'complete');
    pass(`after baseline before completion: ${change} is left alone during local completion`);
  }
  for (const phase of ['published-one', 'published']) {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    crash(r, next, phase);
    fs.renameSync(at(r, 'atlas/Alpha/Sub/new.md'), at(r, 'own-inode'));
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/new.md'), 'incoming');
    const replacement = ino(r, 'Alpha/Sub/new.md');
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': phase === 'published-one' ? 'missing-staged-review' : 'destination-review' });
    assert.equal(ino(r, 'Alpha/Sub/new.md'), replacement);
    assert.deepEqual(baseline(r), tree);
    fs.unlinkSync(at(r, 'atlas/Alpha/Sub/new.md'));
    fs.renameSync(at(r, 'own-inode'), at(r, 'atlas/Alpha/Sub/new.md'));
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'completed' });
    pass(`${phase}: equal-byte replacement is not proof of publication; only the staged inode can recover`);
  }
  for (const phase of ['before-plan', 'planned', 'held', 'published-one', 'published']) {
    for (const issue of ['missing', 'symlink', 'alias', ...(phase === 'before-plan' ? ['file'] : ['replaced'])]) {
      const r = fixture(), tree = baseline(r), next = create(r, tree);
      if (phase !== 'before-plan') crash(r, next, phase);
      if (issue === 'alias') fs.mkdirSync(at(r, 'atlas/Alpha/SUB'));
      else {
        fs.renameSync(at(r, 'atlas/Alpha/Sub'), at(r, 'original'));
        if (issue === 'symlink') fs.symlinkSync(at(r, 'original'), at(r, 'atlas/Alpha/Sub'));
        if (issue === 'replaced') fs.mkdirSync(at(r, 'atlas/Alpha/Sub'));
        if (issue === 'file') fs.writeFileSync(at(r, 'atlas/Alpha/Sub'), 'occupant');
      }
      assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'ancestor-review' });
      assert.deepEqual(baseline(r), tree);
      assert.equal(journals(r).length, phase === 'before-plan' ? 0 : 1);
      if (issue === 'alias') fs.rmdirSync(at(r, 'atlas/Alpha/SUB'));
      else {
        if (issue !== 'missing') fs.rmSync(at(r, 'atlas/Alpha/Sub'), { recursive: true });
        fs.renameSync(at(r, 'original'), at(r, 'atlas/Alpha/Sub'));
      }
      assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'completed' });
      assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep');
      pass(`${phase} ${issue} ancestry: no-follow identity/alias guard refuses publication and acknowledgement, restores safely`);
    }
  }
  for (const phase of ['planned', 'held', 'published-one', 'published']) {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    crash(r, next, phase);
    const saved = load(state(r), 'baseline.json');
    save(state(r), 'baseline.json', { ...saved, tree: { ...tree, sub: { ...tree.sub, place: 1 } } });
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'baseline-review', alpha: 'fenced' });
    assert.equal(baseline(r).fresh, undefined);
    assert.equal(journals(r).length, 1);
    assert.deepEqual(journals(r)[0].ancestors.sub, tree.sub);
    save(state(r), 'baseline.json', saved);
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'completed' });
    pass(`${phase}: original logical ancestor baseline placement is pinned, not refreshed on recovery`);
  }
  for (const problem of ['corrupt', 'baseline-missing', 'baseline-changed', 'root-missing', 'root-replaced', 'config-missing', 'config-changed']) {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    const saved = load(state(r), 'baseline.json');
    if (problem === 'corrupt') fs.writeFileSync(at(hub(r), 'objects', next.fresh.hash), 'corrupt');
    else crash(r, next, 'held');
    if (problem === 'baseline-missing') fs.unlinkSync(at(state(r), 'baseline.json'));
    if (problem === 'baseline-changed') save(state(r), 'baseline.json', { ...saved, tree: { ...tree, fresh: next.fresh } });
    if (problem.startsWith('root-')) {
      fs.renameSync(at(r, 'atlas'), at(r, 'original'));
      if (problem === 'root-replaced') fs.mkdirSync(at(r, 'atlas'));
    }
    if (problem === 'config-missing') fs.unlinkSync(at(state(r), 'config.json'));
    if (problem === 'config-changed') fs.writeFileSync(at(state(r), 'config.json'), '{}');
    const expected = problem === 'corrupt' ? { 'Alpha/Sub/new.md': 'incoming-hash-review' }
      : problem === 'baseline-changed' ? { 'Alpha/Sub/new.md': 'baseline-review' } : { '*': `${problem.split('-')[0]}-review` };
    assert.deepEqual(pull(r, next), expected);
    assert.equal(journals(r).length, problem === 'corrupt' ? 0 : 1);
    assert(!exists(r, `${problem.startsWith('root-') ? 'original' : 'atlas'}/Alpha/Sub/new.md`));
    if (!problem.startsWith('baseline-')) assert.deepEqual(load(state(r), 'baseline.json'), saved);
    pass(`${problem}: failed transfer or durable guard prevents publication and false delivery`);
  }
  for (const phase of ['held', 'published-one']) {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    crash(r, next, phase);
    assert.deepEqual(freeze(r), { frozen: [], stopped: { alpha: 'journal-reserved' } });
    assert.equal(boxes(r).length, 0, 'neither a missing nor already published incoming file is a local creation/deletion');
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'completed' });
    assert.deepEqual(freeze(r), { frozen: [], stopped: {} });
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/new.md'), 'local-save');
    assert.equal(freeze(r).frozen.length, 1);
    assert.deepEqual(boxes(r)[0].request.operations, [{ op: 'edit', entry: 'fresh', expected: 0, hash: hash('local-save') }]);
    pass(`${phase}: real scan reserves the owner through ambiguous publication, then captures only the subsequent local save`);
  }
  {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    assert.deepEqual(pull(r, next, 'occupy-at-publish'), { 'Alpha/Sub/new.md': 'occupied' });
    const original = structuredClone(journals(r)[0]);
    let later = create(r, tree, 'other-id', 'sub', 'NEW.md', 'different-intent');
    later = create(r, later, 'disjoint', 'sub', 'other.md', 'other');
    assert.deepEqual(pull(r, later), { 'Alpha/Sub/new.md': 'occupied', 'Alpha/Sub/NEW.md': 'fenced', 'Alpha/Sub/other.md': 'completed' });
    assert.equal(read(r, 'atlas/Alpha/Sub/new.md'), 'occupant');
    assert.equal(read(r, 'atlas/Alpha/Sub/other.md'), 'other');
    assert.equal(journals(r).length, 2);
    assert.deepEqual(journals(r).find((j) => j.file === 'fresh'), original);
    assert.equal(baseline(r)['other-id'], undefined);
    assert.deepEqual(pull(r, later), { 'Alpha/Sub/new.md': 'occupied', 'Alpha/Sub/NEW.md': 'fenced' });
    assert.equal(journals(r).length, 2);
    pass('unfinished creation reserves its case-fold path across different entry IDs; disjoint same-owner creation progresses');
  }
  {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    crash(r, next, 'held');
    const later = create(r, tree, 'fresh', 'sub', 'new.md', 'later-head');
    // Stop immediately after baseline merge: recovery must use the captured intent before considering a later head.
    crash(r, later, 'baseline');
    assert.equal(read(r, 'atlas/Alpha/Sub/new.md'), 'incoming');
    assert.deepEqual(baseline(r).fresh, next.fresh);
    assert.deepEqual(journals(r)[0].after.fresh, next.fresh);
    assert.equal(journals(r).length, 1);
    pass('a changed hub snapshot during recovery cannot rewrite captured journal intent');
  }
  for (const structural of ['new-directory', 'new-parent', 'moved-directory', 'delete', 'directory-move', 'resurrection']) {
    const r = fixture(), tree = baseline(r);
    if (structural === 'resurrection') {
      const saved = load(state(r), 'baseline.json');
      tree.dead = { ...tree.deep, name: 'dead.md', deleted: true };
      save(state(r), 'baseline.json', { ...saved, tree });
    }
    let next = create(r, edit(r, tree, 'deep', 'remote-deep'));
    if (['new-directory', 'new-parent'].includes(structural)) next.folder = { ...tree.sub, name: 'Folder' };
    if (structural === 'new-parent') next.fresh = { ...next.fresh, parent: 'folder' };
    if (structural === 'moved-directory') next.sub = { ...tree.sub, name: 'Moved', place: 1 };
    if (structural === 'delete') next.a = { ...tree.a, deleted: true };
    // A pure known-ID file move is now an isolated file operation (file-move.md); a directory move stays structural.
    if (structural === 'directory-move') next.sub = { ...tree.sub, parent: 'beta', place: 1 };
    if (structural === 'resurrection') next.dead = { ...tree.dead, deleted: false };
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'dirty');
    const alpha = ino(r, 'Alpha'), sub = ino(r, 'Alpha/Sub');
    assert.deepEqual(pull(r, next), { [structural === 'directory-move' ? 'alpha,beta' : 'alpha']: 'pending-local' });
    assert.deepEqual(baseline(r), tree);
    assert.deepEqual([ino(r, 'Alpha'), ino(r, 'Alpha/Sub')], [alpha, sub]);
    assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep');
    assert(!exists(r, 'atlas/Alpha/Sub/new.md'));
    assert(!exists(r, 'atlas/Beta/a.md'));
    assert(!exists(r, 'atlas/Beta/Sub'));
    assert.equal(journals(r).length, 0);
    fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'alpha-a');
    assert.deepEqual(pull(r, next), { [structural === 'directory-move' ? 'alpha,beta' : 'alpha']: structural === 'resurrection' ? 'baseline-review' : 'completed' });
    assert(!('file' in journals(r)[0]), 'a genuine structural change stays whole-owner');
    if (structural === 'resurrection') {
      // Existing whole-owner journal refuses a tombstone before-value; this seam does not implement resurrection.
      assert.equal(ino(r, 'Alpha'), alpha);
      assert.deepEqual(baseline(r), tree);
      assert(!exists(r, 'atlas/Alpha/Sub/new.md'));
      assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep');
    } else {
      assert.notEqual(ino(r, 'Alpha'), alpha);
      assert.deepEqual(baseline(r), next);
    }
    pass(`${structural}: mixed component stays conservative and never partially installs its new file or stationary edit`);
  }
  {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    crash(r, next, 'held');
    const saved = load(state(r), 'baseline.json');
    fs.unlinkSync(at(r, 'atlas/Alpha/Sub/deep.md'));
    save(state(r), 'baseline.json', { ...saved, tree: { ...tree, deep: { ...tree.deep, name: 'NEW.md', place: 1 } } });
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'baseline-review', alpha: 'fenced' });
    assert.equal(baseline(r).fresh, undefined);
    assert(!exists(r, 'atlas/Alpha/Sub/new.md'));
    assert.equal(journals(r).length, 1);
    pass('baseline sibling namespace drift reserves its physically missing name during creation recovery');
  }
  {
    const r = fixture(), tree = baseline(r);
    fs.renameSync(at(r, 'atlas/Alpha/a.md'), at(r, 'atlas/Beta/moved.md'));
    const [id] = freeze(r).frozen, [box] = boxes(r);
    assert.deepEqual([...box.owners].sort(), ['alpha', 'beta']);
    assert.deepEqual(box.request.operations.map((o) => o.op).sort(), ['create', 'delete']);
    save(at(state(r), 'outcomes'), `${id}.json`, { kind: 'conflict' });
    let next = create(r, tree);
    next = create(r, next, 'betaFresh', 'beta', 'new.md');
    next = create(r, next, 'topFresh', 'root', 'top.md');
    assert.deepEqual(pull(r, next), { alpha: 'fenced', beta: 'fenced', 'top.md': 'completed' });
    assert.deepEqual(boxes(r), [box]);
    assert.equal(read(r, 'atlas/Beta/moved.md'), 'alpha-a');
    assert(!exists(r, 'atlas/Alpha/a.md'));
    assert.deepEqual(baseline(r).a, tree.a);
    assert.equal(baseline(r).fresh, undefined);
    assert.equal(baseline(r).betaFresh, undefined);
    pass('real external-move create/removal request fences both owners intact while a disjoint top-level creation installs');
  }
  for (const phase of ['planned', 'held', 'published-one', 'published']) {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    crash(r, next, phase);
    fs.writeFileSync(at(r, 'atlas/Alpha/Sub/NEW.md'), 'alias');
    const n = ino(r, 'Alpha/Sub/NEW.md');
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'occupied' });
    assert.equal(ino(r, 'Alpha/Sub/NEW.md'), n);
    assert.equal(read(r, 'atlas/Alpha/Sub/NEW.md'), 'alias');
    assert.deepEqual(baseline(r), tree);
    assert.equal(journals(r).length, 1);
    fs.unlinkSync(at(r, 'atlas/Alpha/Sub/NEW.md'));
    assert.deepEqual(pull(r, next), { 'Alpha/Sub/new.md': 'completed' });
    pass(`${phase}: late coexisting target alias prevents publication/acknowledgement without replacing the alias`);
  }
  for (const issue of ['duplicate-existing', 'duplicate-new', 'bad-name', 'excluded', 'missing-parent', 'cycle', 'malformed']) {
    const r = fixture(), tree = baseline(r);
    let next = create(r, tree);
    if (issue === 'duplicate-existing') {
      next.fresh.name = 'DEEP.md';
      fs.unlinkSync(at(r, 'atlas/Alpha/Sub/deep.md'));
    }
    if (issue === 'duplicate-new') next.other = { ...next.fresh, name: 'NEW.md' };
    if (issue === 'bad-name') next.fresh.name = '..';
    if (issue === 'excluded') next.fresh.name = '.git';
    if (issue === 'missing-parent') next.fresh.parent = 'missing';
    if (issue === 'cycle') next.sub = { ...next.sub, parent: 'sub' };
    if (issue === 'malformed') delete next.fresh.name;
    const expected = issue.startsWith('duplicate') ? { alpha: 'collision-review' }
      : ['bad-name', 'excluded'].includes(issue) ? { alpha: 'unsupported-name' } : { '*': 'unsupported-tree' };
    assert.deepEqual(pull(r, next), expected);
    assert.deepEqual(baseline(r), tree);
    assert.equal(journals(r).length, 0);
    assert(!exists(r, 'atlas/Alpha/Sub/new.md'));
    pass(`${issue}: malformed/logically colliding incoming namespace cannot fabricate delivery even when the baseline-owned name is physically missing`);
  }
  {
    const r = fixture(), tree = baseline(r), next = create(r, tree);
    const code = `import importlib,json,os,signal,sys\nfrom pathlib import Path\nm=importlib.import_module('incoming-journal')\noriginal=m.native.exclusive\ndef interrupted(src,name,dst,target):\n    def killed(fd):\n        os.kill(os.getpid(),signal.SIGKILL)\n    m.native.os.fsync=killed\n    original(src,name,dst,target)\nm.native.exclusive=interrupted\nv=json.load(sys.stdin)\nm.pull(Path(sys.argv[1]),v['tree'],v['objects'])\n`;
    const c = spawnSync('python3', ['-B', '-c', code, r], { cwd: fileURLToPath(new URL('.', import.meta.url)),
      input: JSON.stringify({ tree: next, objects: at(hub(r), 'objects') }), encoding: 'utf8', timeout: 120000 });
    assert.equal(c.signal, 'SIGKILL', c.stderr);
    assert.equal(read(r, 'atlas/Alpha/Sub/new.md'), 'incoming');
    assert.equal(journals(r)[0].phase, 'held');
    assert.deepEqual(baseline(r), tree);
    // Instrument fresh-process recovery: both destination parent and emptied staging directory must be flushed.
    const verify = `import importlib,json,os,sys\nfrom pathlib import Path\nm=importlib.import_module('incoming-journal')\noriginal=m.os.fsync\nseen=set()\ndef flush(fd):\n    seen.add(tuple(m.identity(os.fstat(fd))))\n    original(fd)\nm.os.fsync=flush\nv=json.load(sys.stdin)\nprint(json.dumps(m.pull(Path(sys.argv[1]),v['tree'],v['objects'])))\nassert tuple(m.identity(os.stat(sys.argv[1]+'/atlas/Alpha/Sub'))) in seen\nassert any(tuple(m.identity(p.stat())) in seen for p in (Path(sys.argv[1])/'state'/'ops').glob('*/staged')),seen\n`;
    const recovered = spawnSync('python3', ['-B', '-c', verify, r], { cwd: fileURLToPath(new URL('.', import.meta.url)),
      input: JSON.stringify({ tree: next, objects: at(hub(r), 'objects') }), encoding: 'utf8', timeout: 120000 });
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.deepEqual(JSON.parse(recovered.stdout), { 'Alpha/Sub/new.md': 'completed' });
    assert.deepEqual(baseline(r), next);
    assert.equal(journals(r).length, 1);
    pass('SIGKILL inside native publication before parent fsync: staged-inode recovery flushes destination and staging before acknowledgement');
  }
  console.log(`PASS ${groups} database-free file-create groups; synthetic hub, SIGKILL only, no Mac or power-loss proof`);
} finally {
  for (const r of fixtures) fs.rmSync(r, { recursive: true, force: true });
}
