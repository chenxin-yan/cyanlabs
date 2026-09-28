// THROWAWAY: explicit-ID metadata admission + directory counterexamples, not a replica installer.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { container, containerCli, sql, json, literal, hash } from './hub-commit.mjs';

const read = (file) => fs.readFileSync(file, 'utf8');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const live = (tree, id) => tree[id] && !tree[id].deleted;
function location(tree, id) {
  const result = [];
  while (id !== null) {
    assert(live(tree, id));
    const entry = tree[id];
    result.push([id, entry.parent, entry.name, entry.place]);
    id = entry.parent;
  }
  return result;
}
function descendants(tree, id) {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) {
    for (const [key, entry] of Object.entries(tree)) {
      if (!entry.deleted && entry.parent === ids[i]) ids.push(key);
    }
  }
  return ids.sort();
}
function subtree(tree, id) {
  return { location: location(tree, id), entries: descendants(tree, id).map((key) => {
    const e = tree[key];
    return [key, e.parent, e.name, e.kind, e.content, e.place, e.hash];
  }) };
}
function decide(before, request) {
  const tree = structuredClone(before);
  const entry = tree[request.entry];
  const conflict = (reason) => ({ reason });
  if (request.entry === 'root') return conflict('root-operation');
  if (request.op === 'create') {
    if (entry) return conflict('identity-already-used');
  } else if (!live(tree, request.entry)) return conflict('entry-deleted');

  if (request.op === 'edit') {
    if (entry.kind !== 'file' || entry.content !== request.expected) return conflict('stale-content');
    entry.hash = request.hash;
    entry.content++;
  } else if (request.op === 'delete') {
    if (!same(subtree(tree, request.entry), request.expected)) return conflict('changed-subtree');
    for (const id of descendants(tree, request.entry)) {
      tree[id].deleted = true;
      tree[id].place++;
    }
  } else if (request.op === 'move' || request.op === 'create') {
    // ASCII fixture names only: not the production Unicode/portable-name contract.
    if (!/^[A-Za-z0-9_.-]+$/.test(request.name) || ['.', '..', '.git'].includes(request.name.toLowerCase())) {
      return conflict('unsupported-name');
    }
    if (!live(tree, request.parent) || tree[request.parent].kind !== 'dir') return conflict('missing-parent');
    if (!same(location(tree, request.parent), request.to)) return conflict('destination-moved');
    if (request.op === 'move') {
      if (!same(location(tree, request.entry), request.from)) return conflict('source-moved');
      if (descendants(tree, request.entry).includes(request.parent)) return conflict('directory-cycle');
    }
    const occupied = Object.entries(tree).some(([id, e]) => !e.deleted && id !== request.entry &&
      e.parent === request.parent && e.name.toLowerCase() === request.name.toLowerCase());
    if (occupied) return conflict('occupied-destination');
    if (request.op === 'create') {
      // Omitted kind keeps earlier file-create requests unchanged; a directory carries no content digest.
      const kind = request.kind ?? 'file';
      if (kind === 'dir' ? request.hash !== null : kind !== 'file' || typeof request.hash !== 'string') {
        return conflict('unsupported-kind');
      }
      tree[request.entry] = { parent: request.parent, name: request.name, kind,
        content: 0, place: 0, hash: request.hash, deleted: false };
    } else {
      entry.parent = request.parent;
      entry.name = request.name;
      entry.place++;
    }
  } else throw new Error('unsupported synthetic operation');
  return { tree };
}
const capture = () => json('SELECT row_to_json(s) FROM directory_state s;');
const tree = () => capture().tree;
function publish(request, before, decision, rollback = false) {
  return json(`SELECT publish_directory(${literal(request)}, ${before.generation}, ${literal(decision)});
    ${rollback ? 'SELECT 1/0;' : ''}`);
}
function submit(request, interleave) {
  // ponytail: whole-tree JSON CAS for a tiny fixture; production needs bounded subtree storage/validation.
  for (let attempt = 0; attempt < 10; attempt++) {
    const before = capture();
    const decision = decide(before.tree, request);
    if (attempt === 0) interleave?.();
    const result = publish(request, before, decision);
    if (result.kind !== 'retry') return result;
    // Re-evaluate the ORIGINAL preconditions, never replace them with the latest tree.
  }
  throw new Error('metadata contention: no outcome committed for this request');
}

export { location, subtree, decide, capture, publish, submit };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
  { encoding: 'utf8' }).stdout.trim(), 'throwaway', 'refuse a container without the scratch label');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'os-sync-PROTOTYPE-directory-'));
let ownsSchema = false;
const pass = (message) => console.log(`PASS ${message}`);
const blob = (body) => { const digest = hash(body); fs.writeFileSync(path.join(root, digest), body); return digest; };
const A = blob('A'), B = blob('B'), C = blob('C');
const node = (parent, name, kind, digest = null) => ({ parent, name, kind, content: 0, place: 0, hash: digest, deleted: false });
const edit = (id, entry, digest) => ({ id, op: 'edit', entry, expected: tree()[entry].content, hash: digest });
const move = (id, entry, parent, name) => ({ id, op: 'move', entry, parent, name,
  from: location(tree(), entry), to: location(tree(), parent) });
const deletion = (id, entry) => ({ id, op: 'delete', entry, expected: subtree(tree(), entry) });
const create = (id, entry, parent, name) => ({ id, op: 'create', entry, parent, name, hash: C, to: location(tree(), parent) });
function reset() {
  if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
  sql(read(new URL('./directory-state.sql', import.meta.url)));
  ownsSchema = true;
  const initial = { root: node(null, '', 'dir'), project: node('root', 'Project', 'dir'),
    sub: node('project', 'Sub', 'dir'), note: node('project', 'note.md', 'file', A),
    duplicate: node('sub', 'copy.md', 'file', A), other: node('root', 'other.md', 'file', B) };
  sql(`UPDATE directory_state SET tree = ${literal(initial)};`);
}
function resolvedPath(id) {
  return location(tree(), id).map((part) => part[2]).reverse().filter(Boolean).join('/');
}
try {
  console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(), postgres: sql('SELECT version();') }));
  for (const first of ['move', 'edit']) {
    reset();
    const m = move('move-folder', 'project', 'root', 'Moved');
    const e = edit('edit-note', 'note', C);
    for (const request of first === 'move' ? [m, e] : [e, m]) assert.equal(submit(request).kind, 'accepted');
    assert.equal(resolvedPath('note'), 'Moved/note.md');
    assert.equal(tree().note.hash, C);
    assert.equal(tree().duplicate.hash, A);
    pass(`${first} first: explicit folder identity combines move and descendant edit without touching duplicate-content sibling`);
  }
  for (const first of ['move', 'edit']) {
    reset();
    const m = move('move-file', 'note', 'sub', 'renamed.md');
    const e = edit('edit-file', 'note', C);
    for (const request of first === 'move' ? [m, e] : [e, m]) assert.equal(submit(request).kind, 'accepted');
    assert.equal(resolvedPath('note'), 'Project/Sub/renamed.md');
    assert.equal(tree().note.hash, C);
  }
  pass('file move/edit also commute using independent content and placement preconditions');

  for (const change of ['edit', 'create', 'move-out', 'move-in']) {
    reset();
    const remove = deletion('delete-project', 'project');
    const concurrent = change === 'edit' ? edit('concurrent', 'note', C) : change === 'create' ? create('concurrent', 'new', 'sub', 'new.md') :
      change === 'move-out' ? move('concurrent', 'note', 'root', 'note.md') : move('concurrent', 'other', 'sub', 'other.md');
    const result = submit(remove, () => assert.equal(submit(concurrent).kind, 'accepted'));
    assert.equal(result.reason, 'changed-subtree');
    assert(live(tree(), 'project'));
    assert(live(tree(), 'note'));
    assert.equal(capture().generation, 1);
    assert.equal(read(path.join(root, C)), 'C');
    pass(`delete vs descendant ${change}: stale whole-subtree plan fails after SQL CAS retry, not partial deletion`);
  }
  reset();
  const staleEdit = edit('after-delete', 'note', C);
  const staleCreate = create('create-after-delete', 'new', 'sub', 'new.md');
  assert.equal(submit(deletion('delete-project', 'project')).kind, 'accepted');
  assert.equal(submit(staleEdit).reason, 'entry-deleted');
  assert.equal(submit(staleCreate).reason, 'missing-parent');
  assert(!live(tree(), 'note') && !live(tree(), 'sub'));
  assert.equal(read(path.join(root, A)), 'A');
  assert.equal(read(path.join(root, C)), 'C');
  assert.equal(json("SELECT request FROM receipts WHERE id = 'after-delete';").hash, C);
  const reusedIdentity = create('reuse-deleted', 'note', 'root', 'new.md');
  assert.equal(submit(reusedIdentity).reason, 'identity-already-used');
  pass('delete first tombstones the whole subtree; later edit/create cannot resurrect it and candidate/history bytes remain');

  reset();
  const firstMove = move('first-move', 'project', 'root', 'One');
  const competingMove = move('second-move', 'project', 'root', 'Two');
  assert.equal(submit(firstMove).kind, 'accepted');
  const afterMove = capture();
  assert.deepEqual(submit(firstMove), { kind: 'accepted', generation: 1 });
  assert.deepEqual(capture(), afterMove);
  assert.equal(submit(competingMove).reason, 'source-moved');
  assert.throws(() => submit({ ...firstMove, name: 'Reused' }), /operation identity reused/);
  pass('competing moves conflict; lost-response retry keeps one accepted move and changed-input identity reuse fails');

  reset();
  const destinationRace = move('destination-race', 'note', 'root', 'occupied.md');
  assert.equal(submit(destinationRace, () => submit(create('occupy', 'new', 'root', 'occupied.md'))).reason, 'occupied-destination');
  assert.equal(resolvedPath('note'), 'Project/note.md');
  assert.equal(tree().new.hash, C);
  assert.equal(submit(move('case-only', 'project', 'root', 'project')).kind, 'accepted');
  assert.equal(resolvedPath('note'), 'project/note.md');
  assert.equal(submit(create('case-collision', 'collision', 'root', 'PROJECT')).reason, 'occupied-destination');
  assert.equal(submit(move('cycle', 'project', 'sub', 'Loop')).reason, 'directory-cycle');
  assert.equal(submit(create('git-metadata', 'git', 'project', '.git')).reason, 'unsupported-name');
  assert.equal(submit(create('traversal', 'escape', 'project', '../escape')).reason, 'unsupported-name');
  pass('occupied/case-colliding destinations, cycles and unsupported fixture names stop; ASCII case-only move preserves identity');

  reset();
  const nestedDelete = deletion('nested-delete', 'sub');
  const destinationMoved = move('destination-moved', 'other', 'sub', 'other.md');
  submit(move('ancestor-move', 'project', 'root', 'Moved'));
  assert.equal(submit(nestedDelete).reason, 'changed-subtree');
  assert.equal(submit(destinationMoved).reason, 'destination-moved');
  pass('reviewed source/destination ancestry changes invalidate structural operations instead of silently retargeting paths');

  reset();
  const remove = deletion('unrelated-delete', 'project');
  assert.equal(submit(remove, () => submit(edit('unrelated-edit', 'other', C))).kind, 'accepted');
  assert.equal(tree().other.hash, C);
  assert(!live(tree(), 'project'));
  pass('unrelated edit causes a metadata retry, not a false subtree conflict; original reviewed preconditions stay unchanged');

  reset();
  const atomicDelete = deletion('rollback-delete', 'project');
  const before = capture();
  assert.throws(() => publish(atomicDelete, before, decide(before.tree, atomicDelete), true), /division by zero/);
  assert.deepEqual(capture(), before);
  assert.equal(sql('SELECT count(*) FROM receipts;'), '0');
  assert.equal(sql('SELECT count(*) FROM directory_revisions;'), '0');
  assert.equal(submit(atomicDelete).kind, 'accepted');
  pass('SQL failure rolls back the entire subtree decision, log and receipt; same request can retry');

  // Equal bytes have no power to assign a newly observed path to one of two old identities.
  reset();
  const candidates = Object.entries(tree()).filter(([, e]) => !e.deleted && e.hash === A).map(([id]) => id);
  assert.deepEqual(candidates.sort(), ['duplicate', 'note']);
  pass('duplicate-content observation has two possible identities; explicit-ID operations do not validate watcher rename inference');

  const folder = path.join(root, 'local');
  fs.mkdirSync(path.join(folder, 'Project', '.git'), { recursive: true });
  fs.mkdirSync(path.join(folder, 'Project', 'nested'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'Project', '.git', 'config'), 'local git directory');
  fs.writeFileSync(path.join(folder, 'Project', 'nested', '.git'), 'gitdir: external-metadata');
  fs.writeFileSync(path.join(folder, 'Project', 'note.md'), 'A');
  fs.renameSync(path.join(folder, 'Project'), path.join(folder, 'project'));
  assert.equal(read(path.join(folder, 'project', '.git', 'config')), 'local git directory');
  assert.equal(read(path.join(folder, 'project', 'nested', '.git')), 'gitdir: external-metadata');
  assert.equal(read(path.join(folder, 'project', 'note.md')), 'A');
  pass('quiescent same-filesystem folder rename keeps .git directories/files with documents, including an ASCII case-only rename');

  const source = path.join(folder, 'project');
  const destination = path.join(folder, 'Destination');
  assert(!fs.existsSync(destination));
  fs.mkdirSync(destination); // Another writer occupies the path after the last absence check.
  const displaced = fs.statSync(destination).ino;
  const original = fs.statSync(source).ino;
  assert.notEqual(displaced, original);
  fs.renameSync(source, destination);
  assert.equal(fs.statSync(destination).ino, original);
  pass('COUNTEREXAMPLE: check-then-rename replaces a concurrently created empty destination directory; it is not no-clobber');

  const doomed = path.join(folder, 'DeleteMe');
  fs.mkdirSync(doomed);
  fs.writeFileSync(path.join(doomed, 'note.md'), 'A');
  assert.deepEqual(fs.readdirSync(doomed), ['note.md']);
  fs.mkdirSync(path.join(doomed, '.git')); // Excluded local work appears after a clean scan.
  fs.writeFileSync(path.join(doomed, '.git', 'config'), 'unobserved local work');
  fs.rmSync(doomed, { recursive: true });
  assert(!fs.existsSync(path.join(doomed, '.git', 'config')));
  pass('COUNTEREXAMPLE: scan-then-recursive-delete destroys a newly created excluded .git; metadata admission cannot authorize this installer');

  fs.mkdirSync(doomed);
  assert.deepEqual(fs.readdirSync(doomed), []);
  fs.mkdirSync(path.join(doomed, '.git'));
  fs.writeFileSync(path.join(doomed, '.git', 'config'), 'preserved local work');
  assert.throws(() => fs.rmdirSync(doomed), { code: 'ENOTEMPTY' });
  assert.equal(read(path.join(doomed, '.git', 'config')), 'preserved local work');
  pass('empty-directory-only removal stops on late .git instead of erasing it; this does not solve preceding file removals or operation recovery');
  console.log('PASS bounded metadata and filesystem evidence only; no safe native directory installer or complete Sync protocol');
} finally {
  if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
  fs.rmSync(root, { recursive: true, force: true });
}
}
