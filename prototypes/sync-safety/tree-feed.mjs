// THROWAWAY: multi-entry snapshot/feed over directory-state.sql history into a Notes-like projection.
// Evidence for issue 26 only: no protocol selection, transport, cursor encoding, parser or GC.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { container, containerCli, sql, json, literal, hash, store } from './hub-commit.mjs';
import { location, subtree } from './directory-safety.mjs';
import { admit } from './scan-fallback.mjs';
import { repair } from './subtree-lifecycle.mjs';
import { text, content, paused, position, publish } from './notes-feed.mjs';

const script = fileURLToPath(import.meta.url);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Sync-side adapter: Notes receives rows and digest-bound bytes, never Sync tables or current file paths.
// One SELECT binds the accepted tree to its hub generation; that generation is the cursor.
const snapshot = () => json(`SELECT json_build_object('cursor', generation, 'tree', tree) FROM directory_state;`);
function rows(tree) {
  return Object.keys(tree).filter((id) => id !== 'root' && !tree[id].deleted).sort().map((id) => {
    const e = tree[id];
    const derived = location(tree, id).map((part) => part[2]).reverse().filter(Boolean).join('/');
    return { id, path: derived, kind: e.kind, content: e.content, place: e.place, hash: e.hash };
  });
}
function withBodies(hub, list) {
  const result = [];
  for (const row of list) {
    // Bytes by captured digest with integrity verification (content()); never today's path.
    const bytes = row.kind === 'file' ? content(hub, row) : { kind: 'ok', body: null };
    if (bytes.kind !== 'ok') return bytes;
    result.push({ ...row, body: bytes.body });
  }
  return { kind: 'ok', rows: result };
}
function feed(after, limit = 2, hide = null) {
  assert(Number.isSafeInteger(after) && after >= 0, 'invalid cursor');
  assert(Number.isSafeInteger(limit) && limit > 0 && limit <= 10, 'invalid limit');
  // `hide` injects an unexplained missing row into this read only; append-only history is never deleted.
  assert(hide === null || Number.isSafeInteger(hide));
  // One SELECT binds window, observed head and a page of whole recorded commits plus the cursor's base tree.
  // ponytail: whole-tree JSON per commit for a tiny serialized fixture; production needs bounded deltas.
  const page = json(`SELECT json_build_object('floor', w.floor, 'head', s.generation,
    'rows', (SELECT coalesce(json_agg(r ORDER BY generation), '[]') FROM (
      SELECT generation, tree FROM directory_revisions WHERE generation >= ${after} AND generation <= s.generation
      ${hide === null ? '' : `AND generation <> ${hide}`} ORDER BY generation LIMIT ${limit + 1}) r))
    FROM directory_state s CROSS JOIN feed_window w;`);
  if (after < page.floor) return { kind: 'resnapshot', reason: 'cursor-expired' };
  assert(after <= page.head, 'cursor ahead of hub');
  let previous = page.rows[0];
  assert.equal(previous?.generation, after, 'history gap');
  const events = page.rows.slice(1).map((row) => {
    assert.equal(row.generation, previous.generation + 1, 'history gap');
    const event = { from: previous.generation, to: row.generation, before: previous.tree, tree: row.tree };
    previous = row;
    return event;
  });
  assert.equal(events.length, Math.min(limit, page.head - after), 'history gap');
  return { kind: 'ok', events, observedHead: page.head, next: previous.generation };
}
function changes(hub, event) {
  const before = new Map(rows(event.before).map((row) => [row.id, row]));
  const after = rows(event.tree);
  // Moved-folder descendants differ by derived path even when their content/place versions do not.
  const upserted = withBodies(hub, after.filter((row) => !same(before.get(row.id), row)));
  if (upserted.kind !== 'ok') return upserted;
  const live = new Set(after.map((row) => row.id));
  return { kind: 'ok', event: { from: event.from, to: event.to,
    removed: [...before.keys()].filter((id) => !live.has(id)), upserted: upserted.rows } };
}
function expire(hub, digest) {
  // Fixture expiry, not GC: one locked statement refuses a digest still live at ANY accepted entry.
  // ponytail: re-admitting an already expired digest is not handled; real GC must own that lifecycle.
  const marked = json(`LOCK TABLE directory_state IN SHARE MODE;
    WITH marked AS (INSERT INTO expired_contents SELECT ${text(digest)} WHERE NOT EXISTS (
      SELECT FROM directory_state s, jsonb_each(s.tree) e
      WHERE NOT (e.value->>'deleted')::boolean AND e.value->>'hash' = ${text(digest)}) RETURNING hash)
    SELECT to_json(count(*)) FROM marked;`);
  assert.equal(marked, 1, 'refuse to expire live content');
  fs.unlinkSync(path.join(hub, 'objects', digest));
}

// Notes-side projection: reuses notes-feed.sql generations, serving pointer and publish().
const applySQL = (g, event, fail = false) => `SELECT notes.apply_tree(${text(g)}, ${literal(event)}, ${fail});`;
function installSQL(hub, g, snap, fail = false) {
  const result = withBodies(hub, rows(snap.tree));
  if (result.kind !== 'ok') return result;
  return `SELECT notes.install_tree(${text(g)}, ${snap.cursor}, ${literal(result.rows)}, ${fail});`;
}
function build(hub, g, snap = snapshot(), fail = false) {
  const statement = installSQL(hub, g, snap, fail);
  if (typeof statement !== 'string') return statement;
  sql(statement);
  return { kind: 'ok', position: snap.cursor };
}
function replay(hub, g, batch, fail = false) {
  if (batch.kind !== 'ok') return batch;
  for (const event of batch.events) {
    if (event.to <= position(g)) continue;
    const result = changes(hub, event);
    if (result.kind !== 'ok') return result;
    sql(applySQL(g, result.event, fail));
  }
  return { kind: 'ok', position: position(g) };
}
const entriesOf = (g) => `(SELECT coalesce(json_agg(e ORDER BY e.id COLLATE "C"), '[]') FROM (
  SELECT id, path, kind, content, place, hash, body FROM notes.entries WHERE generation = ${g}) e)`;
const view = (g) => json(`SELECT json_build_object('position', g.position, 'entries', ${entriesOf('g.name')})
  FROM notes.generations g WHERE g.name = ${text(g)};`);
function serving(minimum = 0) {
  assert(Number.isSafeInteger(minimum) && minimum >= 0, 'invalid minimum');
  // Pointer, checkpoint and every row come from one statement snapshot.
  const result = json(`SELECT json_build_object('generation', s.generation, 'position', g.position,
    'entries', ${entriesOf('s.generation')}) FROM notes.serving s LEFT JOIN notes.generations g ON g.name = s.generation;`);
  if (result.position === null) return { kind: 'unavailable' };
  if (result.position < minimum) return { kind: 'not-ready', position: result.position };
  return { kind: 'ok', ...result };
}

export { snapshot, rows, feed, changes, expire, installSQL, applySQL, build, replay, view, serving };

const main = process.argv[1] && path.resolve(process.argv[1]) === script;
if (main && process.argv[2] === '--replay-child') {
  sql(applySQL(process.argv[3], JSON.parse(process.argv[4])));
  process.kill(process.pid, 'SIGKILL');
} else if (main) {
  assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway', 'refuse a container without the scratch label');
  const hub = fs.mkdtempSync(path.join(os.tmpdir(), 'os-sync-PROTOTYPE-tree-feed-'));
  let ownsHub = false, ownsNotes = false, groups = 0;
  const pass = (message) => { groups++; console.log(`PASS ${message}`); };
  const schema = (name) => sql(fs.readFileSync(new URL(name, import.meta.url), 'utf8'));
  const projection = () => { schema('./notes-feed.sql'); ownsNotes = true; schema('./tree-feed.sql'); };
  const tree = () => snapshot().tree;
  const counts = () => sql('SELECT (SELECT count(*) FROM directory_revisions), (SELECT count(*) FROM receipts);');
  const exists = (g) => sql(`SELECT count(*) FROM notes.generations WHERE name = ${text(g)};`) === '1';
  const paths = (entries) => Object.fromEntries(entries.map((e) => [e.path, e.body]));
  const expectedAt = (generation) => {
    const result = withBodies(hub, rows(json(`SELECT tree FROM directory_revisions WHERE generation = ${generation};`)));
    assert.equal(result.kind, 'ok');
    return result.rows;
  };
  const covered = (minimum = 0) => {
    const result = serving(minimum);
    assert.equal(result.kind, 'ok');
    assert.deepEqual(result.entries, expectedAt(result.position));
    return result;
  };
  const edit = (entry, body) => ({ op: 'edit', entry, expected: tree()[entry].content, hash: hash(body) });
  const move = (entry, parent, name) => ({ op: 'move', entry, parent, name,
    from: location(tree(), entry), to: location(tree(), parent) });
  const removal = (entry) => ({ op: 'delete', entry, expected: subtree(tree(), entry) });
  const create = (entry, parent, name, body = null) => ({ op: 'create', entry, parent, name,
    kind: body === null ? 'dir' : 'file', hash: body === null ? null : hash(body), to: location(tree(), parent) });
  function write(id, operations, bodies = []) {
    // Existing path: verify/store bytes, then one admission decision, then materialize before acknowledging.
    for (const body of bodies) store(hub, body);
    const outcome = admit({ id, operations });
    repair(hub);
    return outcome;
  }
  const accept = (id, operations, bodies) => {
    const outcome = write(id, operations, bodies);
    assert.equal(outcome.kind, 'accepted', JSON.stringify(outcome));
    return outcome.generation;
  };
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(), containerCli,
      postgres: sql('SELECT version();'), fsync: sql('SHOW fsync;'), synchronous_commit: sql('SHOW synchronous_commit;') }));
    schema('./directory-state.sql');
    ownsHub = true;
    projection();
    fs.mkdirSync(path.join(hub, 'objects'));
    const node = (parent, name, contentVersion, place, body = null) => ({ parent, name, kind: body === null ? 'dir' : 'file',
      content: contentVersion, place, hash: body === null ? null : store(hub, body), deleted: false });
    const seed = { root: node(null, '', 0, 0), project: node('root', 'Project', 0, 3), sub: node('project', 'Sub', 0, 1),
      deep: node('sub', 'Deep', 0, 2), note: node('project', 'note.md', 4, 1, 'A'), copy: node('sub', 'copy.md', 2, 5, 'A'),
      other: node('root', 'other.md', 7, 0, 'B'), empty: node('root', 'Empty', 0, 6) };
    // Seed floor 10 is the oldest servable history; no earlier rows are fabricated.
    sql(`UPDATE directory_state SET generation = 10, tree = ${literal(seed)};
      INSERT INTO directory_revisions SELECT generation, tree FROM directory_state;
      CREATE TABLE feed_window (floor integer NOT NULL); INSERT INTO feed_window VALUES (10);
      CREATE TABLE expired_contents (hash text PRIMARY KEY);`);
    repair(hub);

    assert.deepEqual(serving(), { kind: 'unavailable' });
    const seeded = snapshot();
    assert.equal(seeded.cursor, 10);
    const maxEntryRevision = Math.max(...Object.values(seeded.tree).flatMap((e) => [e.content, e.place]));
    assert.equal(maxEntryRevision, 7);
    assert.deepEqual(feed(maxEntryRevision), { kind: 'resnapshot', reason: 'cursor-expired' });
    assert.deepEqual(feed(0), { kind: 'resnapshot', reason: 'cursor-expired' });
    assert.deepEqual(feed(9), { kind: 'resnapshot', reason: 'cursor-expired' });
    assert.deepEqual(feed(10), { kind: 'ok', events: [], observedHead: 10, next: 10 });
    assert.deepEqual(build(hub, 'initial', seeded), { kind: 'ok', position: 10 });
    assert.deepEqual(serving(), { kind: 'unavailable' });
    publish('initial');
    assert.deepEqual(paths(covered(10).entries), { Project: null, 'Project/Sub': null, 'Project/Sub/Deep': null,
      'Project/note.md': 'A', 'Project/Sub/copy.md': 'A', 'other.md': 'B', Empty: null });
    assert.throws(() => expire(hub, hash('A')), /refuse to expire live content/);
    assert(fs.existsSync(path.join(hub, 'objects', hash('A'))));
    pass('seed floor 10: tree+generation cursor in one read; pre-seed and entry-revision cursors resnapshot; nested/empty dirs and a shared digest project as rows');

    const beforeWrites = snapshot();
    const batch = [edit('note', 'C'), edit('other', 'D'), create('fresh', 'root', 'Fresh')];
    assert.equal(accept('batch', batch, ['C', 'D']), 11);
    assert.equal(counts(), '2|1');
    assert.deepEqual([tree().note.content, tree().other.content, tree().copy.content], [5, 8, 2]);
    assert.equal(accept('move-project', [move('project', 'root', 'Moved')]), 12);
    assert.equal(fs.readFileSync(path.join(hub, 'atlas/Moved/note.md'), 'utf8'), 'C');
    assert(!fs.existsSync(path.join(hub, 'atlas/Project')));
    build(hub, 'rebuild', beforeWrites);
    assert.deepEqual(view('rebuild'), { position: 10, entries: expectedAt(10) });
    assert.equal(paths(view('rebuild').entries)['Project/note.md'], 'A');
    assert.equal(serving().generation, 'initial');
    const firstPage = feed(10);
    assert.deepEqual([firstPage.events.map((e) => e.to), firstPage.next, firstPage.observedHead], [[11, 12], 12, 12]);
    assert.deepEqual(replay(hub, 'rebuild', firstPage), { kind: 'ok', position: 12 });
    assert.equal(serving().position, 10);
    publish('rebuild');
    covered(12);
    pass('three-entry batch is one generation; commits after snapshot but before blob reads rebuild from captured digests and replay to 12');

    assert.deepEqual(paths(serving().entries), { Moved: null, 'Moved/Sub': null, 'Moved/Sub/Deep': null,
      'Moved/note.md': 'C', 'Moved/Sub/copy.md': 'A', 'other.md': 'D', Empty: null, Fresh: null });
    const copyRow = serving().entries.find((e) => e.id === 'copy');
    assert.deepEqual([copyRow.content, copyRow.place], [2, 5]);
    const moveEvent = changes(hub, feed(11).events[0]).event;
    assert.deepEqual(moveEvent.upserted.map((row) => row.id), ['copy', 'deep', 'note', 'project', 'sub']);
    assert.deepEqual(moveEvent.removed, []);
    assert.throws(() => expire(hub, hash('A')), /refuse to expire live content/);
    assert.equal(accept('delete-sub', [removal('sub')]), 13);
    const deleteEvent = changes(hub, feed(12).events[0]).event;
    assert.deepEqual([deleteEvent.removed, deleteEvent.upserted], [['copy', 'deep', 'sub'], []]);
    replay(hub, 'rebuild', feed(12));
    assert.deepEqual(Object.keys(paths(covered(13).entries)).sort(), ['Empty', 'Fresh', 'Moved', 'Moved/note.md', 'other.md']);
    pass('folder move rewrites five descendant rows with unchanged versions; digest reused by another ID stays unexpirable; folder delete removes all descendants');

    assert.equal(counts(), '4|3');
    assert.deepEqual(write('batch', batch), { kind: 'accepted', generation: 11 });
    assert.equal(counts(), '4|3');
    assert.throws(() => admit({ id: 'batch', operations: batch.slice(1) }), /operation identity reused/);
    const conflict = write('stale-candidate', [{ ...edit('note', 'CONFLICT'), expected: 4 }], ['CONFLICT']);
    assert.equal(conflict.reason, 'stale-content');
    assert.equal(counts(), '4|4');
    assert(fs.existsSync(path.join(hub, 'objects', hash('CONFLICT'))));
    assert.deepEqual(feed(13).events, []);
    const afterConflict = serving();
    replay(hub, 'rebuild', feed(12));
    assert.deepEqual(serving(), afterConflict);
    assert(!afterConflict.entries.some((e) => e.body === 'CONFLICT' || e.hash === hash('CONFLICT')));
    pass('same-request retry returns generation 11 without a row; changed reuse fails; conflict receipt appends no commit and stored candidate bytes never project');

    assert.equal(accept('page-1', [edit('other', 'E')], ['E']), 14);
    assert.equal(accept('page-2', [edit('note', 'F')], ['F']), 15);
    assert.equal(accept('page-3', [create('new', 'project', 'new.md', 'G')], ['G']), 16);
    const page = feed(13);
    assert.deepEqual([page.events.map((e) => e.to), page.next, page.observedHead], [[14, 15], 15, 16]);
    replay(hub, 'rebuild', page);
    assert.deepEqual(serving(16), { kind: 'not-ready', position: 15 });
    replay(hub, 'rebuild', feed(page.next));
    covered(16);
    const caughtUp = serving();
    replay(hub, 'rebuild', feed(13));
    assert.deepEqual(serving(), caughtUp);
    assert.throws(() => feed(13, 2, 14), /history gap/);
    assert.throws(() => feed(13, 2, 13), /history gap/);
    assert.throws(() => feed(15, 2, 16), /history gap/);
    assert.throws(() => feed(14, 2, 16), /history gap/);
    assert.throws(() => feed(17), /cursor ahead of hub/);
    for (const bad of ['13', 13.5, -1, NaN, null]) assert.throws(() => feed(bad), /invalid cursor/);
    for (const bad of [0, 11, 1.5, '2']) assert.throws(() => feed(13, bad), /invalid limit/);
    assert.deepEqual(feed(16), { kind: 'ok', events: [], observedHead: 16, next: 16 });
    pass('pages continue from the last delivered commit, not observed head; duplicates are harmless; missing base/interior/head rows, ahead and malformed cursors/limits fail');

    assert.equal(accept('rename-folder', [move('project', 'root', 'Renamed')]), 17);
    assert.equal(accept('two-edits', [edit('note', 'H'), edit('new', 'I')], ['H', 'I']), 18);
    const ordered = feed(16);
    const renameEvent = changes(hub, ordered.events[0]).event;
    assert.equal(renameEvent.upserted.length, 3);
    assert.throws(() => replay(hub, 'rebuild', { kind: 'ok', events: [ordered.events[1]] }), /feed gap/);
    assert.deepEqual(serving(), caughtUp);
    assert.throws(() => replay(hub, 'rebuild', ordered, true), /injected projection failure/);
    assert.deepEqual(serving(), caughtUp);
    const abortApply = await paused(applySQL('rebuild', renameEvent));
    try { assert.deepEqual(serving(), caughtUp); }
    finally { await abortApply(true); }
    assert.deepEqual(serving(), caughtUp);
    const killed = spawnSync(process.execPath, [script, '--replay-child', 'rebuild', JSON.stringify(renameEvent)], { encoding: 'utf8' });
    assert.equal(killed.signal, 'SIGKILL', killed.stderr);
    assert.equal(covered(17).position, 17);
    assert.deepEqual(replay(hub, 'rebuild', ordered), { kind: 'ok', position: 18 });
    const replayed = covered(18);
    sql(applySQL('rebuild', renameEvent));
    assert.deepEqual(serving(), replayed);
    pass('out-of-order commit stops; SQL exception and terminated backend hide all three rows of a folder rename; SIGKILL after commit resumes once');

    assert.throws(() => build(hub, 'failed-install', snapshot(), true), /injected projection failure/);
    assert(!exists('failed-install'));
    const abortInstall = await paused(installSQL(hub, 'paused-install', snapshot()));
    try { assert(!exists('paused-install')); }
    finally { await abortInstall(true); }
    assert(!exists('paused-install'));
    assert.deepEqual(serving(), replayed);
    pass('snapshot rows and cursor install atomically across SQL exception and terminated backend');

    sql("INSERT INTO notes.generations VALUES ('incomplete', NULL);");
    assert.throws(() => publish('incomplete'), /incomplete generation/);
    assert.throws(() => publish('initial'), /regress checkpoint/);
    const rebuildFrom = snapshot();
    build(hub, 'next', rebuildFrom);
    for (const [id, body] of [['during-1', 'J'], ['during-2', 'K'], ['during-3', 'L']]) accept(id, [edit('other', body)], [body]);
    assert.deepEqual(replay(hub, 'next', feed(rebuildFrom.cursor)), { kind: 'ok', position: 20 });
    assert.deepEqual(serving(), replayed);
    const releasePublish = await paused("SELECT notes.publish('next');");
    try { assert.deepEqual(serving(), replayed); }
    finally { await releasePublish(); }
    assert.deepEqual(serving(21), { kind: 'not-ready', position: 20 });
    assert.equal(covered(20).generation, 'next');
    assert.equal(feed(20).observedHead, 21);
    replay(hub, 'next', feed(20));
    const published = covered(21);
    build(hub, 'unpublished');
    const abortPublish = await paused("SELECT notes.publish('unpublished');");
    try { assert.deepEqual(serving(), published); }
    finally { await abortPublish(true); }
    assert.deepEqual(serving(), published);
    pass('old generation serves while replacement builds; incomplete/regressive/aborted publish rejected; bounded catch-up publishes behind head as not-ready');

    sql('UPDATE feed_window SET floor = 20;');
    assert.deepEqual(feed(19), { kind: 'resnapshot', reason: 'cursor-expired' });
    assert.equal(feed(20).kind, 'ok');
    assert.deepEqual(replay(hub, 'rebuild', feed(18)), { kind: 'resnapshot', reason: 'cursor-expired' });
    assert.equal(position('rebuild'), 18);
    const stale = snapshot();
    assert.equal(accept('after-snapshot', [edit('other', 'M')], ['M']), 22);
    assert.throws(() => expire(hub, hash('H')), /refuse to expire live content/);
    expire(hub, hash('L'));
    assert.deepEqual(build(hub, 'expired-snapshot', stale), { kind: 'resnapshot', reason: 'content-expired' });
    assert(!exists('expired-snapshot'));
    assert.deepEqual(serving(), published);
    assert.deepEqual(build(hub, 'content-reset'), { kind: 'ok', position: 22 });
    publish('content-reset');
    covered(22);
    assert.equal(accept('expiring-event', [edit('other', 'N')], ['N']), 23);
    assert.equal(accept('after-expiring-event', [edit('other', 'O')], ['O']), 24);
    const expiring = feed(22);
    expire(hub, hash('N'));
    assert.deepEqual(replay(hub, 'content-reset', expiring), { kind: 'resnapshot', reason: 'content-expired' });
    assert.equal(covered(22).position, 22);
    assert.equal(counts(), '15|15');
    assert.equal(json('SELECT tree FROM directory_revisions WHERE generation = 23;').other.hash, hash('N'));
    assert.deepEqual(build(hub, 'event-reset'), { kind: 'ok', position: 24 });
    publish('event-reset');
    covered(24);
    pass('fixture cursor/content expiry requests resnapshot without skipping; live digests refused; history/receipts retained; newer snapshot recovers');

    assert.equal(accept('unreadable', [edit('other', 'P'), edit('note', 'Q')], ['P', 'Q']), 25);
    const object = path.join(hub, 'objects', hash('P'));
    fs.renameSync(object, `${object}.held`);
    assert.throws(() => replay(hub, 'event-reset', feed(24)), /ENOENT/);
    assert.equal(covered(24).position, 24);
    fs.writeFileSync(object, 'corrupt');
    assert.throws(() => replay(hub, 'event-reset', feed(24)), /revision content corrupt/);
    assert.equal(covered(24).position, 24);
    fs.rmSync(object);
    fs.renameSync(`${object}.held`, object);
    replay(hub, 'event-reset', feed(24));
    covered(25);
    pass('missing or corrupt bytes without expiry evidence are operational failures leaving checkpoint and rows unchanged');

    const oldTree = snapshot().tree;
    assert.equal(accept('split-read', [edit('other', 'R')], ['R']), 26);
    const wrongCursor = snapshot().cursor;
    build(hub, 'split-read', { cursor: wrongCursor, tree: oldTree });
    assert.deepEqual(feed(wrongCursor).events, []);
    assert.equal(paths(view('split-read').entries)['other.md'], 'P');
    assert.notDeepEqual(view('split-read').entries, expectedAt(26));
    pass('NEGATIVE CONTROL: old tree plus a separately read newer cursor claims 26 but silently misses an accepted edit');

    const beforeLoss = snapshot();
    sql('DROP SCHEMA notes CASCADE;');
    ownsNotes = false;
    projection();
    assert.deepEqual(serving(), { kind: 'unavailable' });
    assert.deepEqual(serving(26), { kind: 'unavailable' });
    assert.deepEqual(snapshot(), beforeLoss);
    assert.equal(accept('index-down', [edit('other', 'S')], ['S']), 27);
    assert.equal(content(hub, snapshot().tree.other).body, 'S');
    assert.equal(fs.readFileSync(path.join(hub, 'atlas/other.md'), 'utf8'), 'S');
    assert.deepEqual(serving(), { kind: 'unavailable' });
    build(hub, 'lost-index-reset');
    publish('lost-index-reset');
    covered(27);
    pass('losing the projection leaves hub state, saves and accepted reads working; unavailable until a fresh snapshot rebuilds');
    console.log(`PASS ${groups} bounded multi-entry feed groups; no parser, transport, replica cursor, GC, Mac or power-loss certification`);
  } finally {
    if (ownsNotes) sql('DROP SCHEMA notes CASCADE;');
    if (ownsHub) sql('DROP SCHEMA probe CASCADE;');
    fs.rmSync(hub, { recursive: true, force: true });
  }
}
