// THROWAWAY test harness for issue 34: schema setup, synthetic seeding and oracle reads.
// This is test code with direct Sync-table access (an oracle); Notes code never imports it.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql, json, literal, store } from '../sync-safety/hub-commit.mjs';
import { repair } from '../sync-safety/subtree-lifecycle.mjs';
import { rows, serving } from '../sync-safety/tree-feed.mjs';
import { initIndex } from './notes-move.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => fs.readFileSync(path.join(here, file), 'utf8');

export function schema() {
  sql('DROP SCHEMA IF EXISTS probe CASCADE; DROP SCHEMA IF EXISTS notes CASCADE;');
  sql(read('../sync-safety/directory-state.sql'));
  sql('CREATE TABLE feed_window (floor integer NOT NULL); CREATE TABLE expired_contents (hash text PRIMARY KEY);');
  sql(read('../sync-safety/notes-feed.sql'));
  sql(read('../sync-safety/tree-feed.sql'));
  sql(read('notes-move.sql'));
}
export const dropSchemas = () => sql('DROP SCHEMA IF EXISTS probe CASCADE; DROP SCHEMA IF EXISTS notes CASCADE;');

// files: { path: body }; dirs: extra (possibly empty) folders. Seeds accepted generation 1 and a ready index.
export function seed(hub, files, dirs = []) {
  schema();
  fs.rmSync(hub, { recursive: true, force: true });
  fs.mkdirSync(path.join(hub, 'objects'), { recursive: true });
  const tree = { root: { parent: null, name: '', kind: 'dir', content: 0, place: 0, hash: null, deleted: false } };
  const ids = new Map([['', 'root']]);
  let n = 0;
  const dir = (p) => {
    if (ids.has(p)) return ids.get(p);
    const parent = dir(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
    const id = `e${++n}`;
    tree[id] = { parent, name: p.slice(p.lastIndexOf('/') + 1), kind: 'dir', content: 0, place: 0, hash: null, deleted: false };
    ids.set(p, id);
    return id;
  };
  for (const d of dirs) dir(d);
  for (const [p, body] of Object.entries(files)) {
    const parent = dir(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
    tree[`e${++n}`] = { parent, name: p.slice(p.lastIndexOf('/') + 1), kind: 'file', content: 1, place: 0,
      hash: store(hub, Buffer.from(body, 'utf8')), deleted: false };
  }
  sql(`UPDATE directory_state SET generation = 1, tree = ${literal(tree)};
    INSERT INTO directory_revisions SELECT generation, tree FROM directory_state; INSERT INTO feed_window VALUES (1);`);
  repair(hub);
  initIndex(hub);
}

// Oracle: accepted files { path: body } at the hub head, read by committed digest.
export function atlas(hub) {
  const tree = json('SELECT tree FROM directory_state;');
  return Object.fromEntries(rows(tree).filter((r) => r.kind === 'file')
    .map((r) => [r.path, fs.readFileSync(path.join(hub, 'objects', r.hash), 'utf8')]));
}
// Oracle: accepted files with identity and content revision, for property.mjs.
export const entries = (hub) => rows(json('SELECT tree FROM directory_state;')).filter((r) => r.kind === 'file')
  .map((r) => ({ id: r.id, path: r.path, content: r.content, body: fs.readFileSync(path.join(hub, 'objects', r.hash), 'utf8') }));
// Oracle: the serving generation's outside-move records (every state), oldest first.
export const records = () => json(`SELECT coalesce(json_agg(s ORDER BY position, created), '[]') FROM notes.suggestions s
  JOIN notes.serving v ON v.generation = s.generation;`);
export const folders = () => rows(json('SELECT tree FROM directory_state;')).filter((r) => r.kind === 'dir').map((r) => r.path).sort();
export const idAt = (p) => rows(json('SELECT tree FROM directory_state;')).find((r) => r.path === p)?.id;
export const generation = () => json('SELECT to_json(generation) FROM directory_state;');
export const receipts = () => json('SELECT coalesce(json_agg(id ORDER BY id), \'[]\') FROM receipts;');
// Published ordinary-file tree on the hub (what Sync materialized), independent of SQL state.
export function published(hub) {
  const out = {};
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), rel);
      else out[rel] = fs.readFileSync(path.join(dir, e.name), 'utf8');
    }
  };
  walk(path.join(hub, 'atlas'), '');
  return out;
}
// The serving index must equal the accepted tree AT ITS OWN POSITION: never a mix of commits.
export function coherent(hub) {
  const s = serving();
  if (s.kind !== 'ok') return s;
  const tree = json(`SELECT tree FROM directory_revisions WHERE generation = ${s.position};`);
  const expected = rows(tree).map((r) => ({ ...r,
    body: r.kind === 'file' ? fs.readFileSync(path.join(hub, 'objects', r.hash), 'utf8') : null }));
  const sort = (list) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
  if (JSON.stringify(sort(s.entries)) !== JSON.stringify(sort(expected))) throw new Error(`index at ${s.position} is not the accepted tree at ${s.position}`);
  return { kind: 'ok', position: s.position };
}
