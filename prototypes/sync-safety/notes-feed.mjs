// THROWAWAY: snapshot/replay boundaries over the existing single-file hub probe.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { container, containerCli, sqlCommand, sqlArgs, prefix, sql, json, literal, hash, request, submit } from './hub-commit.mjs';

const script = fileURLToPath(import.meta.url);
const text = (value) => `(${literal(value)} #>> '{}')`;
const pass = (message) => console.log(`PASS ${message}`);

// Sync-side adapter: Notes receives values/bytes, never these tables or file paths.
const capture = () => json(`SELECT json_build_object('cursor', revision, 'revision', revision, 'hash', hash) FROM head;`);
function content(root, entry) {
  if (entry.hash === null) return { kind: 'ok', body: null };
  const expired = () => json(`SELECT to_json(EXISTS(SELECT FROM expired_contents WHERE hash = ${text(entry.hash)}));`);
  if (expired()) return { kind: 'resnapshot', reason: 'content-expired' };
  let bytes;
  try { bytes = fs.readFileSync(path.join(root, 'objects', entry.hash)); }
  catch (error) {
    if (error.code === 'ENOENT' && expired()) return { kind: 'resnapshot', reason: 'content-expired' };
    throw error;
  }
  assert.equal(hash(bytes), entry.hash, 'revision content corrupt');
  return { kind: 'ok', body: bytes.toString('utf8') };
}
function feed(after, limit = 2) {
  assert(Number.isSafeInteger(after) && after >= 0);
  assert(Number.isSafeInteger(limit) && limit > 0 && limit <= 10);
  // One SELECT binds the window, observed head and batch to the same database snapshot.
  const batch = json(`SELECT json_build_object('floor', w.floor, 'head', h.revision,
    'entries', (SELECT coalesce(json_agg(r ORDER BY revision), '[]') FROM (
      SELECT revision, hash FROM revisions WHERE revision > ${after} AND revision <= h.revision
      ORDER BY revision LIMIT ${limit}) r)) FROM head h CROSS JOIN feed_window w;`);
  if (after < batch.floor) return { kind: 'resnapshot', reason: 'cursor-expired' };
  assert(after <= batch.head, 'cursor ahead of hub');
  let previous = after;
  const events = batch.entries.map((entry) => {
    const event = { ...entry, from: previous, to: entry.revision };
    previous = event.to;
    return event;
  });
  return { kind: 'ok', events, observedHead: batch.head, next: previous };
}

// Notes-side projection: a row and its checkpoint commit together; generations stay private until published.
const position = (g) => json(`SELECT position FROM notes.generations WHERE name = ${text(g)};`);
const applySQL = (g, event, fail = false) => `SELECT notes.apply(${text(g)}, ${literal(event)}, ${fail});`;
function install(g, snapshot, body) {
  sql(`INSERT INTO notes.generations VALUES (${text(g)}, ${snapshot.cursor});
    ${body === null ? '' : `INSERT INTO notes.rows VALUES (${text(g)}, ${snapshot.revision}, ${text(body)});`}`);
}
function replay(root, g, batch, fail = false) {
  if (batch.kind !== 'ok') return batch;
  for (const event of batch.events) {
    if (event.to <= position(g)) continue;
    const result = content(root, event);
    if (result.kind !== 'ok') return result;
    sql(applySQL(g, { ...event, body: result.body }, fail));
  }
  return { kind: 'ok', position: position(g) };
}
function serving(minimum = 0) {
  assert(Number.isSafeInteger(minimum) && minimum >= 0);
  const result = json(`SELECT json_build_object('generation', s.generation, 'position', g.position,
    'revision', r.revision, 'body', r.body) FROM notes.serving s
    LEFT JOIN notes.generations g ON g.name = s.generation
    LEFT JOIN notes.rows r ON r.generation = g.name;`);
  if (result.position === null) return { kind: 'unavailable' };
  if (result.position < minimum) return { kind: 'not-ready', position: result.position };
  return { kind: 'ok', ...result };
}
const publish = (g) => sql(`SELECT notes.publish(${text(g)});`);

// Hold an actual SQL transaction at a deterministic barrier, without sleeps or polling.
async function paused(statement) {
  const child = spawn(sqlCommand, sqlArgs);
  let output = '', errors = '';
  let readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const timeout = setTimeout(() => { child.kill(); readyReject(new Error('SQL barrier timeout')); }, 10000);
  child.stdout.on('data', (bytes) => { output += bytes; if (output.includes('PROBE_PAUSED')) readyResolve(); });
  child.stderr.on('data', (bytes) => { errors += bytes; });
  child.on('error', readyReject);
  const closed = new Promise((resolve) => child.on('close', (code) => {
    clearTimeout(timeout);
    readyReject(new Error(`SQL closed before barrier: ${errors}`));
    resolve({ code, errors });
  }));
  child.stdin.write(prefix + statement + '\n\\echo PROBE_PAUSED\n');
  await ready;
  return async (abort = false) => {
    child.stdin.end(abort ? 'SELECT pg_terminate_backend(pg_backend_pid());\n' : '');
    const result = await closed;
    if (abort) { assert.notEqual(result.code, 0); assert.match(result.errors, /terminating connection/); }
    else assert.equal(result.code, 0, result.errors);
  };
}

export { text, content, paused, position, publish };

const main = process.argv[1] && path.resolve(process.argv[1]) === script;
if (main && process.argv[2] === '--replay-child') {
  sql(applySQL(process.argv[3], JSON.parse(process.argv[4])));
  process.kill(process.pid, 'SIGKILL');
} else if (main) {
  assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'os-sync-PROTOTYPE-notes-'));
  let ownsHub = false, ownsNotes = false;
  const write = (id, body) => submit(root, request(id, capture().revision, body));
  const build = (name) => {
    const snapshot = capture();
    const result = content(root, snapshot);
    assert.equal(result.kind, 'ok');
    install(name, snapshot, result.body);
    return snapshot;
  };
  function expire(digest) {
    assert.notEqual(capture().hash, digest, 'fixture cannot expire current content');
    sql(`INSERT INTO expired_contents VALUES (${text(digest)});`);
    fs.unlinkSync(path.join(root, 'objects', digest));
  }
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(), postgres: sql('SELECT version();') }));
    sql(fs.readFileSync(new URL('./hub-commit.sql', import.meta.url), 'utf8'));
    ownsHub = true;
    sql(`CREATE TABLE feed_window (floor integer NOT NULL); INSERT INTO feed_window VALUES (0);
      CREATE TABLE expired_contents (hash text PRIMARY KEY);`);
    sql(fs.readFileSync(new URL('./notes-feed.sql', import.meta.url), 'utf8'));
    ownsNotes = true;
    for (const name of ['objects', 'atlas']) fs.mkdirSync(path.join(root, name));
    assert.deepEqual(serving(), { kind: 'unavailable' });
    write('seed', 'A');
    build('initial'); publish('initial');
    assert.equal(serving().body, 'A');
    pass('no usable index is unavailable; a complete snapshot enables the first generation');

    const snapshot = capture();
    write('during-snapshot', 'B');
    assert.equal(content(root, snapshot).body, 'A');
    install('rebuild', snapshot, content(root, snapshot).body);
    const batch = feed(snapshot.cursor);
    assert.equal(batch.events.length, 1);
    assert.equal(replay(root, 'rebuild', batch).position, 2);
    assert.equal(serving().body, 'A');
    write('after-batch', 'C');
    const releasePublish = await paused(`SELECT notes.publish('rebuild');`);
    try { assert.equal(serving().generation, 'initial'); }
    finally { await releasePublish(); }
    assert.equal(serving().body, 'B');
    assert.deepEqual(serving(3), { kind: 'not-ready', position: 2 });
    assert.equal(feed(serving().position).observedHead, 3);
    assert.equal(replay(root, 'rebuild', feed(2)).position, 3);
    assert.equal(serving(3).body, 'C');
    pass('snapshot-bound bytes plus replay cover edits during rebuild; atomic publication may be honestly behind the hub');

    const duplicate = feed(1);
    const beforeDuplicate = serving();
    replay(root, 'rebuild', duplicate);
    assert.deepEqual(serving(), beforeDuplicate);
    write('next-edit', 'D');
    write('later-edit', 'E');
    const ordered = feed(3);
    assert.throws(() => replay(root, 'rebuild', { kind: 'ok', events: [ordered.events[1]] }), /feed gap/);
    assert.deepEqual(serving(), beforeDuplicate);
    assert.throws(() => replay(root, 'rebuild', ordered, true), /injected projection failure/);
    assert.deepEqual(serving(), beforeDuplicate);
    pass('duplicates do not regress; out-of-order delivery and failure between row/checkpoint leave the old coherent index');

    const event = { ...ordered.events[0], body: content(root, ordered.events[0]).body };
    const abort = await paused(applySQL('rebuild', event));
    try { assert.deepEqual(serving(), beforeDuplicate); }
    finally { await abort(true); }
    assert.deepEqual(serving(), beforeDuplicate);
    const killed = spawnSync(process.execPath, [script, '--replay-child', 'rebuild', JSON.stringify(event)], { encoding: 'utf8' });
    assert.equal(killed.signal, 'SIGKILL', killed.stderr);
    assert.equal(serving().position, 4);
    assert.equal(serving().body, 'D');
    replay(root, 'rebuild', ordered);
    assert.equal(serving().position, 5);
    assert.equal(serving().body, 'E');
    pass('terminated SQL backend rolls back; worker SIGKILL after commit restarts from the durable checkpoint');

    const accepted = capture();
    const conflicted = submit(root, request('stale-candidate', 1, 'conflict-only'));
    assert.equal(conflicted.kind, 'conflict');
    assert.deepEqual(capture(), accepted);
    assert.deepEqual(feed(5).events, []);
    assert.equal(serving().body, 'E');
    write('delete', null);
    replay(root, 'rebuild', feed(5));
    assert.equal(serving(6).kind, 'ok');
    assert.equal(serving().body, null);
    assert.equal(serving().position, 6);
    pass('conflicts never become indexed edits; accepted deletion advances coverage without phantom content');

    sql("INSERT INTO notes.generations VALUES ('incomplete', NULL);");
    assert.throws(() => publish('incomplete'), /incomplete generation/);
    assert.throws(() => publish('initial'), /regress checkpoint/);
    const beforeRebuildFailure = serving();
    build('unpublished');
    const abortPublish = await paused("SELECT notes.publish('unpublished');");
    try { assert.deepEqual(serving(), beforeRebuildFailure); }
    finally { await abortPublish(true); }
    assert.deepEqual(serving(), beforeRebuildFailure);
    pass('incomplete, regressive and aborted rebuilds cannot replace the usable serving index');

    write('after-delete', 'F');
    sql('UPDATE feed_window SET floor = 7;');
    assert.deepEqual(feed(6), { kind: 'resnapshot', reason: 'cursor-expired' });
    assert.deepEqual(serving(), beforeRebuildFailure);
    build('cursor-reset'); publish('cursor-reset');
    assert.equal(serving(7).body, 'F');
    assert.deepEqual(feed(7).events, []);
    assert.throws(() => feed(99), /cursor ahead of hub/);
    pass('expired cursor requests resnapshot, while a valid caught-up cursor returns an empty feed');

    const expiringSnapshot = capture();
    write('newer-than-snapshot', 'G');
    expire(expiringSnapshot.hash);
    assert.deepEqual(content(root, expiringSnapshot), { kind: 'resnapshot', reason: 'content-expired' });
    assert.equal(serving().body, 'F');
    build('content-reset'); publish('content-reset');
    assert.equal(serving().body, 'G');
    write('expiring-event', 'H');
    write('after-expiring-event', 'I');
    const expiringBatch = feed(8);
    expire(expiringBatch.events[0].hash);
    assert.deepEqual(replay(root, 'content-reset', expiringBatch), { kind: 'resnapshot', reason: 'content-expired' });
    assert.equal(serving().position, 8);
    assert.equal(serving().body, 'G');
    build('event-reset'); publish('event-reset');
    assert.equal(serving().body, 'I');
    pass('expired snapshot or event bytes stop the attempt without skipped content; a newer snapshot recovers');

    write('unreadable-content', 'J');
    const missing = path.join(root, 'objects', capture().hash);
    fs.renameSync(missing, missing + '.held');
    assert.throws(() => replay(root, 'event-reset', feed(10)), /ENOENT/);
    assert.equal(serving().position, 10);
    assert.equal(serving().body, 'I');
    fs.renameSync(missing + '.held', missing);
    replay(root, 'event-reset', feed(10));
    assert.equal(serving().body, 'J');
    pass('unexplained missing bytes are an operational failure, not expiry or an empty successful result');

    // A broken split read demonstrates why snapshot metadata and cursor must be bound together.
    const oldEntry = capture();
    write('split-read-negative-control', 'K');
    const wrongCursor = capture().cursor;
    assert.equal(content(root, oldEntry).body, 'J');
    assert.deepEqual(feed(wrongCursor).events, []);
    assert.notEqual(content(root, oldEntry).body, content(root, capture()).body);
    pass('negative control: old snapshot bytes plus a separately read new cursor miss an accepted edit');

    write('page-one', 'L'); write('page-two', 'M'); write('page-three', 'N');
    const firstPage = feed(serving().position);
    assert.equal(firstPage.events.length, 2);
    assert(firstPage.next < firstPage.observedHead);
    replay(root, 'event-reset', firstPage);
    assert.equal(serving().body, 'L');
    replay(root, 'event-reset', feed(firstPage.next));
    assert.equal(serving(capture().cursor).body, 'N');
    pass('bounded feed pagination resumes at the last delivered event, not the newer observed head');

    const beforeIndexLoss = capture();
    sql('DROP SCHEMA notes CASCADE;');
    sql(fs.readFileSync(new URL('./notes-feed.sql', import.meta.url), 'utf8'));
    assert.deepEqual(serving(), { kind: 'unavailable' });
    assert.deepEqual(capture(), beforeIndexLoss);
    assert.equal(write('index-down', 'L').kind, 'accepted');
    assert.equal(content(root, capture()).body, 'L');
    build('lost-index-reset'); publish('lost-index-reset');
    assert.equal(serving(capture().cursor).body, 'L');
    pass('losing the entire derived index does not lose hub state or block saves; resnapshot reconstructs it');
    console.log('PASS bounded Notes projection checks; no multi-file, parser, native-replica, GC or power-loss certification');
  } finally {
    if (ownsNotes) sql('DROP SCHEMA notes CASCADE;');
    if (ownsHub) sql('DROP SCHEMA probe CASCADE;');
    fs.rmSync(root, { recursive: true, force: true });
  }
}
