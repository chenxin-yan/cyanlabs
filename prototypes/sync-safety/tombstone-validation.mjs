// THROWAWAY: database-free whole-owner tombstone validation at the pull/recovery seam; synthetic hub, SIGKILL only.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { hash, store } from './hub-commit.mjs';
import { save, load } from './scan-fallback.mjs';
import { decide, subtree } from './directory-safety.mjs';
import { python } from './incoming-journal.mjs';

const at = path.join, fixtures = [], failed = [];
let groups = 0;
// Every group runs, so a red run names each failing case instead of only the first.
function group(label, fn) {
  try { fn(); groups++; console.log(`PASS ${label}`); } catch (error) { failed.push(label); console.log(`FAIL ${label}: ${error.message}`); }
}
const state = (r) => at(r, 'state');
const hub = (r) => at(r, 'hub');
const baseline = (r) => load(state(r), 'baseline.json').tree;
const read = (r, rel) => fs.readFileSync(at(r, rel), 'utf8');
const exists = (r, rel) => fs.existsSync(at(r, rel));
const ops = (r) => fs.readdirSync(at(state(r), 'ops')).filter((n) => exists(r, `state/ops/${n}/journal.json`));
const journals = (r) => ops(r).map((n) => load(at(state(r), 'ops', n), 'journal.json'));
// Every Atlas path with its inode and file bytes: any displacement, publication or rewrite changes it.
const atlas = (r) => fs.readdirSync(at(r, 'atlas'), { recursive: true }).sort().map((rel) => {
  const s = fs.lstatSync(at(r, 'atlas', rel));
  return [rel, s.ino, s.isFile() ? read(r, `atlas/${rel}`) : null];
});
function fixture() {
  const r = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-tombstone-'));
  fixtures.push(r);
  for (const d of ['hub/objects', 'atlas/Alpha/Sub', 'atlas/Beta', 'state/ops', 'state/objects', 'state/captures',
    'state/held-requests', 'state/held-outcomes', 'state/outbox', 'state/outcomes', 'state/sent']) fs.mkdirSync(at(r, d), { recursive: true });
  const entry = (parent, name, kind, body) => ({ parent, name, kind, content: 0, place: 0,
    hash: body === undefined ? null : store(hub(r), body), deleted: false });
  const tree = { root: entry(null, '', 'dir'), alpha: entry('root', 'Alpha', 'dir'), sub: entry('alpha', 'Sub', 'dir'),
    a: entry('alpha', 'a.md', 'file', 'alpha-a'), deep: entry('sub', 'deep.md', 'file', 'deep'),
    beta: entry('root', 'Beta', 'dir'), b: entry('beta', 'b.md', 'file', 'beta-b'), top: entry('root', 'top.md', 'file', 'top') };
  for (const [rel, body] of [['Alpha/a.md', 'alpha-a'], ['Alpha/Sub/deep.md', 'deep'], ['Beta/b.md', 'beta-b'], ['top.md', 'top']]) {
    fs.writeFileSync(at(r, 'atlas', rel), body);
  }
  const config = JSON.stringify({ threshold: 10 });
  fs.writeFileSync(at(state(r), 'config.json'), config);
  const s = fs.statSync(at(r, 'atlas'));
  save(state(r), 'baseline.json', { root: [s.dev, s.ino], policy: hash(config), generation: 10, tree });
  return r;
}
// The exact hub tombstones from the explicit-ID metadata helper.
const remove = (tree, id) => {
  const decision = decide(tree, { op: 'delete', entry: id, expected: subtree(tree, id) });
  assert(decision.tree, decision.reason);
  return decision.tree;
};
const edit = (r, tree, id, body) => ({ ...tree, [id]: { ...tree[id], content: tree[id].content + 1, hash: store(hub(r), body) } });
const tombstone = (r, parent, name, kind = 'file') => ({ parent, name, kind, content: 0, place: 1,
  hash: kind === 'file' ? store(hub(r), `${name}-history`) : null, deleted: true });
// A valid tombstone that skips a revision is ineligible for isolated deletion: the whole-owner path takes it.
const skipped = (tree) => ({ ...tree, a: { ...tree.a, deleted: true, place: 2 } });
const child = (r, tree, fault = '') => python('pull', r, { tree, objects: at(hub(r), 'objects') }, fault);
const pull = (r, tree, fault = '') => { const c = child(r, tree, fault); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
const crash = (r, tree, fault) => { const c = child(r, tree, fault); assert.equal(c.signal, 'SIGKILL', c.stderr + c.stdout); };

try {
  group('dangling-parent tombstone of a live file is rejected before any journal; it cannot displace live contents', () => {
    const r = fixture(), tree = baseline(r), files = atlas(r);
    const next = remove(tree, 'a');
    next.a = { ...next.a, parent: 'missing' };
    assert.deepEqual(pull(r, next), { '*': 'unsupported-tree' });
    assert.deepEqual(atlas(r), files);
    assert.deepEqual(baseline(r), tree);
    assert.deepEqual(ops(r), [], 'no staging, journal or held original');
  });
  const historical = {
    dangling: [(r) => ({ ghost: tombstone(r, 'missing', 'ghost.md') }), 'unsupported-tree'],
    'file-parent': [(r) => ({ ghost: tombstone(r, 'b', 'ghost.md') }), 'unsupported-tree'],
    'tombstoned-file-parent': [(r) => ({ dead: tombstone(r, 'beta', 'dead.md'), ghost: tombstone(r, 'dead', 'ghost.md') }), 'unsupported-tree'],
    'self-cycle': [(r) => ({ loop: tombstone(r, 'loop', 'Loop', 'dir') }), 'unsupported-tree'],
    'two-cycle': [(r) => ({ one: tombstone(r, 'two', 'One', 'dir'), two: tombstone(r, 'one', 'Two', 'dir') }), 'unsupported-tree'],
    'live-under-deleted': [(r) => ({ gone: tombstone(r, 'beta', 'Gone', 'dir'), kept: { ...tombstone(r, 'gone', 'Kept', 'dir'), deleted: false },
      ghost: tombstone(r, 'kept', 'ghost.md') }), 'unsupported-tree'],
    'unsafe-name': [(r) => ({ ghost: tombstone(r, 'beta', 'bad name') }), 'unsupported-name'],
    'dot-name': [(r) => ({ ghost: tombstone(r, 'beta', '..') }), 'unsupported-name'],
    'excluded-name': [(r) => ({ ghost: tombstone(r, 'beta', '.git', 'dir') }), 'unsupported-name'],
    'unknown-kind': [(r) => ({ ghost: { ...tombstone(r, 'beta', 'ghost'), kind: 'link' } }), 'unsupported-kind'],
    'numeric-kind': [(r) => ({ ghost: { ...tombstone(r, 'beta', 'ghost'), kind: 7 } }), 'unsupported-kind'],
    'bad-digest': [(r) => ({ ghost: { ...tombstone(r, 'beta', 'ghost.md'), hash: 'not-a-digest' } }), 'unsupported-kind'],
    'missing-digest': [(r) => ({ ghost: { ...tombstone(r, 'beta', 'ghost.md'), hash: null } }), 'unsupported-kind'],
    'numeric-name': [(r) => ({ ghost: { ...tombstone(r, 'beta', 'ghost.md'), name: 5 } }), 'unsupported-tree'],
    'missing-field': [(r) => { const ghost = tombstone(r, 'beta', 'ghost.md'); delete ghost.parent; return { ghost }; }, 'unsupported-tree'],
  };
  for (const [issue, [records, reason]] of Object.entries(historical)) {
    group(`${issue}: malformed historical record with no live component rejects the snapshot; a disjoint edit waits`, () => {
      const r = fixture(), tree = baseline(r), files = atlas(r);
      assert.deepEqual(pull(r, { ...edit(r, tree, 'b', 'beta-2'), ...records(r) }), { '*': reason });
      assert.deepEqual(atlas(r), files);
      assert.deepEqual(baseline(r), tree);
      assert.deepEqual(ops(r), []);
    });
  }
  group('malformed tombstone input is rejected before a pending whole-owner journal resumes publication', () => {
    const r = fixture(), tree = baseline(r), valid = skipped(tree);
    crash(r, valid, 'held');
    const files = atlas(r), [saved] = journals(r);
    assert(!exists(r, 'atlas/Alpha'), 'the owner is displaced into held/');
    assert.deepEqual(pull(r, { ...valid, ghost: tombstone(r, 'missing', 'ghost.md') }), { '*': 'unsupported-tree' });
    assert.deepEqual(atlas(r), files, 'no publication before rejection');
    assert.deepEqual(journals(r), [saved]);
    assert.deepEqual(baseline(r), tree);
    assert.deepEqual(pull(r, valid), { alpha: 'completed' });
    assert.deepEqual([exists(r, 'atlas/Alpha/a.md'), read(r, 'atlas/Alpha/Sub/deep.md')], [false, 'deep']);
    assert.deepEqual(baseline(r), valid);
  });
  for (const phase of ['planned', 'held', 'published', 'baseline']) {
    group(`${phase}: an unfinished journal carrying a captured malformed tombstone stops under a now-valid snapshot`, () => {
      const r = fixture(), tree = baseline(r), valid = skipped(tree);
      crash(r, valid, phase);
      // Model the pre-fix capture: the same journal, but the unvalidated hub tombstone as its after-value.
      const [op] = ops(r), folder = at(state(r), 'ops', op), journal = load(folder, 'journal.json');
      journal.after.a = { ...journal.after.a, parent: 'missing' };
      save(folder, 'journal.json', journal);
      if (phase === 'baseline') {
        const b = load(state(r), 'baseline.json');
        save(state(r), 'baseline.json', { ...b, tree: { ...b.tree, a: journal.after.a } });
      }
      const files = atlas(r), bytes = read(r, `state/ops/${op}/journal.json`), before = baseline(r);
      assert.deepEqual(pull(r, valid), { alpha: 'unsupported-tree' });
      assert.deepEqual(pull(r, edit(r, valid, 'top', 'top-2')), { alpha: 'unsupported-tree', 'top.md': 'completed' },
        'disjoint work still progresses');
      assert.deepEqual(atlas(r).filter(([rel]) => rel !== 'top.md'), files.filter(([rel]) => rel !== 'top.md'),
        'no further displacement or publication');
      assert.equal(read(r, `state/ops/${op}/journal.json`), bytes, 'captured intent is neither rebased nor erased');
      assert.deepEqual({ ...baseline(r), top: before.top }, before, 'not acknowledged, and a corrupt baseline is not repaired');
      assert.deepEqual(ops(r).length, 2);
    });
  }
  group('later baseline delivery cannot supply missing ancestry for a malformed legacy journal', () => {
    const r = fixture(), tree = baseline(r), valid = skipped(tree);
    crash(r, valid, 'planned');
    const [op] = ops(r), folder = at(state(r), 'ops', op), journal = load(folder, 'journal.json');
    delete journal.history;
    journal.after.a = { ...journal.after.a, parent: 'missing' };
    save(folder, 'journal.json', journal);
    const original = atlas(r).filter(([rel]) => !rel.startsWith('Beta'));
    const bytes = read(r, `state/ops/${op}/journal.json`);
    const next = { ...valid, missing: { parent: 'beta', name: 'Later', kind: 'dir', content: 0, place: 0, hash: null, deleted: false } };
    assert.deepEqual(pull(r, next), { alpha: 'unsupported-tree', beta: 'completed' });
    assert.deepEqual(baseline(r).missing, next.missing, 'disjoint delivery makes the formerly missing ID available');
    assert.deepEqual(pull(r, next), { alpha: 'unsupported-tree' }, 'later ancestry must not rehabilitate captured malformed intent');
    assert.deepEqual(atlas(r).filter(([rel]) => !rel.startsWith('Beta')), original);
    assert.deepEqual(baseline(r).a, tree.a, 'malformed intent is never acknowledged');
    assert.equal(read(r, `state/ops/${op}/journal.json`), bytes, 'original intent stays intact and stopped');
  });
  group('whole-folder deletion keeps deleted-directory ancestry; a new ID then reuses the tombstoned names', () => {
    const r = fixture(), tree = baseline(r), gone = remove(tree, 'sub');
    assert.deepEqual([gone.sub.deleted, gone.deep.deleted, gone.deep.parent], [true, true, 'sub']);
    assert.deepEqual(pull(r, gone), { alpha: 'completed' });
    assert(!exists(r, 'atlas/Alpha/Sub'));
    assert.deepEqual(baseline(r), gone);
    const reuse = { ...remove(gone, 'top'),
      again: { parent: 'alpha', name: 'Sub', kind: 'dir', content: 0, place: 0, hash: null, deleted: false },
      copy: { parent: 'again', name: 'DEEP.md', kind: 'file', content: 0, place: 0, hash: store(hub(r), 'new-deep'), deleted: false },
      recreated: { parent: 'root', name: 'TOP.md', kind: 'file', content: 0, place: 0, hash: store(hub(r), 'new-top'), deleted: false } };
    assert.deepEqual(pull(r, reuse), { alpha: 'completed', 'top.md': 'completed' });
    assert.deepEqual([read(r, 'atlas/Alpha/Sub/DEEP.md'), read(r, 'atlas/TOP.md'), exists(r, 'atlas/top.md')], ['new-deep', 'new-top', false]);
    assert.deepEqual(baseline(r), reuse);
  });
  for (const phase of ['', 'planned', 'held', 'published', 'baseline']) {
    group(`${phase || 'direct'}: skipped move/edit/delete metadata under a created-then-deleted parent installs and recovers`, () => {
      const r = fixture(), tree = baseline(r);
      // The hub created P, moved and edited a into it, then deleted both; deep moved to Beta, then deleted.
      const next = { ...tree, p: tombstone(r, 'alpha', 'P', 'dir'),
        a: { ...tree.a, parent: 'p', name: 'moved.md', content: 2, hash: store(hub(r), 'edited'), place: 3, deleted: true },
        deep: { ...tree.deep, parent: 'beta', place: 2, deleted: true } };
      if (phase) crash(r, next, phase);
      assert.deepEqual(pull(r, next), { alpha: 'completed' });
      assert.deepEqual([exists(r, 'atlas/Alpha/a.md'), exists(r, 'atlas/Alpha/Sub/deep.md'), read(r, 'atlas/Beta/b.md')], [false, false, 'beta-b']);
      const { p, ...merged } = next;
      assert.deepEqual(baseline(r), merged, 'only touched entries merge');
      assert.deepEqual(journals(r).map((j) => [j.phase, Object.keys(j.history).sort()]), [['complete', ['alpha', 'beta', 'p', 'root']]]);
      assert.deepEqual(pull(r, next), {});
    });
  }
  assert.deepEqual(failed, [], `${failed.length} failing group(s)`);
  console.log(`PASS ${groups} database-free tombstone-validation groups; synthetic hub, SIGKILL only, no Postgres, Mac or power-loss proof`);
} finally {
  for (const r of fixtures) fs.rmSync(r, { recursive: true, force: true });
}
