// THROWAWAY Sync-side interface for issue 34. Never parses Markdown and never imports Notes code.
// Reuses the Sync prototype unchanged: publish_directory() (directory-state.sql) for admission,
// decide()/decideBatch() for preconditions, store()/repair() for bytes and tree publication, and the
// tree-feed snapshot/feed adapter for readers. The only additions are listed in README.md:
//   1. submitAt(): one batch mixing a known-identity move with conditional content edits, admitted only if
//      the Atlas is still at `atPosition`; otherwise refused with `position-changed` (no re-evaluation).
//   2. An opaque caller `intent` stored with the request receipt and returned by outcome().
import * as fs from 'node:fs';
import * as path from 'node:path';
import { sql, json, literal, hash, store } from '../sync-safety/hub-commit.mjs';
import { location, subtree, capture, publish, submit } from '../sync-safety/directory-safety.mjs';
import { admit, decideBatch } from '../sync-safety/scan-fallback.mjs';
import { repair } from '../sync-safety/subtree-lifecycle.mjs';
import { snapshot, rows, feed, changes, build } from '../sync-safety/tree-feed.mjs';

// Review N5: every entry point (scenarios, try-it, property test, the Notes `--worker` child, harness) imports this module.
// Without the private socket the Sync prototype falls back to `docker exec … psql`, so refuse before any SQL
// (imports are evaluated first, but none of them runs SQL at load).
if (!process.env.SYNC_PROTOTYPE_PGHOST) {
  throw new Error('refusing to run: SYNC_PROTOTYPE_PGHOST is not set (use run-all.sh or try-it.sh, which start a private unix-socket Postgres)');
}

// Negative controls only (README "Negative controls"); empty in every normal run.
const MUTANT = new Set((process.env.NOTES_MOVE_MUTANT ?? '').split(',').filter(Boolean));
const boundary = (point, fault) => { if (point === fault) process.kill(process.pid, 'SIGKILL'); };

const head = () => json('SELECT to_json(generation) FROM directory_state;');
// Accepted listing (no bytes) bound to its position: browsing independent of any Notes index.
function accepted() {
  const snap = snapshot();
  return { position: snap.cursor, rows: rows(snap.tree) };
}
// Accepted bytes of one path, by its committed digest.
function read(hub, filePath) {
  const row = accepted().rows.find((r) => r.path === filePath && r.kind === 'file');
  return row ? { ...row, body: fs.readFileSync(path.join(hub, 'objects', row.hash), 'utf8') } : null;
}

// Entries named by an edit in a conflict receipt, whether a single-entry edit or a replica batch (`operations[]`).
// Notes' own refused batches (they carry `atPosition`) are not replica conflicts. The prototype has no manual
// resolution step, so every such conflict counts as unresolved.
const conflicts = () => new Set(json(`SELECT coalesce(json_agg(DISTINCT o->>'entry'), '[]') FROM receipts,
  jsonb_array_elements(coalesce(request->'operations', jsonb_build_array(request))) o
  WHERE outcome->>'kind' = 'conflict' AND NOT request ? 'atPosition' AND o->>'op' = 'edit';`));

// request: { id, atPosition, move: { entry, parent (dir id | null for Atlas root), name } | null,
//            edits: [{ entry, expected (content version), hash }], intent (opaque JSON) }
// bodies: candidate file contents (strings) whose digests the edits name.
function submitAt(hub, request, bodies, fault = '') {
  for (const body of bodies) store(hub, Buffer.from(body, 'utf8'));
  boundary('bytes-staged', fault);
  const current = capture();
  // Bind placement preconditions to the tree the caller planned against, so the request (and thus its
  // receipt comparison) depends only on the caller's input and position.
  const planned = MUTANT.has('no-position') ? current.tree
    : json(`SELECT coalesce((SELECT tree FROM directory_revisions WHERE generation = ${Number(request.atPosition)}), 'null');`);
  if (!planned) return { kind: 'position-changed', position: current.generation };
  const operations = [];
  if (request.move) {
    const parent = request.move.parent ?? 'root';
    operations.push({ op: 'move', entry: request.move.entry, parent, name: request.move.name,
      from: location(planned, request.move.entry), to: location(planned, parent) });
  }
  for (const e of request.edits) {
    const expected = MUTANT.has('no-revision') ? current.tree[e.entry]?.content : e.expected;
    operations.push({ op: 'edit', entry: e.entry, expected, hash: e.hash });
  }
  const proposal = { id: request.id, atPosition: request.atPosition, operations, intent: request.intent };
  const observed = MUTANT.has('no-position') ? current.generation : request.atPosition;
  const outcome = publish(proposal, { generation: observed }, decideBatch(current.tree, proposal));
  if (outcome.kind === 'retry') return { kind: 'position-changed', position: head() };
  boundary('sql-committed', fault);
  repair(hub, fault);
  boundary('response-lost', fault);
  return outcome;
}

// Recover a request by operation identity: materialize committed state before answering (Sync's gate).
function outcome(hub, id) {
  const row = json(`SELECT coalesce((SELECT row_to_json(r) FROM receipts r WHERE id = ${literal(id)} #>> '{}'), 'null');`);
  if (row) repair(hub);
  return row;
}

// Single-entry conditional edit (an ordinary Notes save).
function save(hub, id, entry, expected, body) {
  const digest = store(hub, Buffer.from(body, 'utf8'));
  const result = submit({ id, op: 'edit', entry, expected, hash: digest });
  repair(hub);
  return result;
}

// Stand-in for another device's healthy scan arriving as ONE replica batch (scan-fallback admission):
// an external move is a removal plus a creation with a NEW identity; Sync never claims a rename.
// changes: [{ kind: 'move'|'edit'|'create'|'mkdir'|'delete', path, to?, body?, expected? (stale edit) }]
let counter = 0;
function external(hub, id, list) {
  const tree = capture().tree;
  const byPath = new Map(rows(tree).map((r) => [r.path, r.id]));
  const parentOf = (p) => (p.includes('/') ? byPath.get(p.slice(0, p.lastIndexOf('/'))) : 'root');
  const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1);
  const operations = [];
  for (const c of list) {
    const entry = byPath.get(c.path);
    if (c.kind === 'edit') operations.push({ op: 'edit', entry, expected: c.expected ?? tree[entry].content, hash: store(hub, Buffer.from(c.body)) });
    if (c.kind === 'delete' || c.kind === 'move') operations.push({ op: 'delete', entry, expected: subtree(tree, entry) });
    if (c.kind === 'create' || c.kind === 'move' || c.kind === 'mkdir') {
      const target = c.kind === 'move' ? c.to : c.path;
      const bytes = c.kind === 'move' ? fs.readFileSync(path.join(hub, 'objects', tree[entry].hash)) : c.body;
      const fresh = `x${++counter}-${process.pid}`;
      operations.push({ op: 'create', entry: fresh, parent: parentOf(target), name: nameOf(target),
        kind: c.kind === 'mkdir' ? 'dir' : 'file', hash: c.kind === 'mkdir' ? null : store(hub, Buffer.from(bytes)),
        to: location(tree, parentOf(target)) });
      byPath.set(target, fresh);
      // A folder created earlier in the same batch is a valid parent for later creations (decideBatch applies in order).
      if (c.kind === 'mkdir') tree[fresh] = { parent: parentOf(target), name: nameOf(target), kind: 'dir', content: 0, place: 0, hash: null, deleted: false };
    }
  }
  const result = admit({ id, operations });
  repair(hub);
  return result;
}

export { head, accepted, read, conflicts, submitAt, outcome, save, external, feed, changes, build, hash, MUTANT };
