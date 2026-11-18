// THROWAWAY: real files + scratch Postgres, one fixed path, no replica installer.
// Run with Node 24 LTS; scratch-container instructions are in hub-commit.md.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
const container = 'os-sync-commit-prototype';
const containerCli = process.env.SYNC_PROTOTYPE_CONTAINER_CLI ?? 'docker';
assert(['docker', 'podman'].includes(containerCli));
// Optional private unix-socket Postgres instead of the container (used by prototypes/notes-move).
const socket = process.env.SYNC_PROTOTYPE_PGHOST;
const sqlCommand = socket ? 'psql' : containerCli;
const sqlArgs = [...(socket ? ['-h', socket] : ['exec', '-i', container, 'psql']), '-X', '-qAt', '-v', 'ON_ERROR_STOP=1',
  '--single-transaction', '-U', 'postgres', '-d', 'sync_prototype', '-f', '-'];
const prefix = 'SET LOCAL search_path = probe; SET LOCAL synchronous_commit = on;\n';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const read = (file) => fs.readFileSync(file, 'utf8');
const literal = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
function sql(statement) {
  const result = spawnSync(sqlCommand, sqlArgs, { input: prefix + statement, encoding: 'utf8' });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout.trim();
}
const json = (statement) => JSON.parse(sql(statement));
const head = () => json('SELECT row_to_json(h) FROM head h;');
const lookup = (id) => json(`SELECT coalesce((SELECT outcome FROM receipts WHERE id = ${literal(id)} #>> '{}'), 'null'::jsonb);`);
const snapshot = () => json(`SELECT json_build_object(
  'head', (SELECT row_to_json(h) FROM head h),
  'receipts', (SELECT coalesce(json_agg(r ORDER BY id), '[]') FROM receipts r),
  'revisions', (SELECT coalesce(json_agg(r ORDER BY revision), '[]') FROM revisions r),
  'conflicts', (SELECT coalesce(json_agg(c ORDER BY id), '[]') FROM conflicts c));`);
const request = (id, expected, body, resolve = null) => ({ id, expected, body, resolve });
function validate(input) {
  assert.deepEqual(Object.keys(input).sort(), ['body', 'expected', 'id', 'resolve']);
  assert.match(input.id, /^[a-z0-9-]{1,80}$/);
  assert(Number.isSafeInteger(input.expected) && input.expected >= 0);
  assert(input.body === null || typeof input.body === 'string');
  assert(input.resolve === null || /^[a-z0-9-]{1,80}$/.test(input.resolve));
}
function metadata(input) {
  validate(input);
  return { id: input.id, expected: input.expected, path: 'note.md',
    hash: input.body === null ? null : hash(input.body), resolve: input.resolve };
}
function flush(file) {
  const fd = fs.openSync(file, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function boundary(stage, fault) {
  if (stage === fault) process.kill(process.pid, 'SIGKILL');
}
function store(root, bytes, fault) {
  const digest = hash(bytes);
  // ponytail: retain every object in this bounded run; production needs recovery/conflict-aware GC.
  const folder = path.join(root, 'objects');
  const target = path.join(folder, digest);
  if (!fs.existsSync(target)) {
    const temporary = path.join(folder, 'staging');
    fs.writeFileSync(temporary, bytes);
    if (fault === 'capacity') throw Object.assign(new Error('injected ENOSPC before content flush'), { code: 'ENOSPC' });
    if (fault === 'corrupt-transfer') fs.appendFileSync(temporary, '!');
    assert.equal(hash(fs.readFileSync(temporary)), digest, 'transfer hash mismatch');
    flush(temporary);
    fs.renameSync(temporary, target);
  }
  assert.equal(hash(fs.readFileSync(target)), digest, 'stored content hash mismatch');
  flush(target);
  flush(folder);
  return digest;
}
function stage(root, input, fault) {
  const meta = metadata(input);
  if (meta.hash !== null) store(root, input.body, fault);
  boundary('bytes', fault);
  return meta;
}
function materialize(root, fault) {
  const current = head();
  const folder = path.join(root, 'atlas');
  const live = path.join(folder, 'note.md');
  if (current.hash === null) {
    fs.rmSync(live, { force: true });
  } else {
    const bytes = fs.readFileSync(path.join(root, 'objects', current.hash));
    assert.equal(hash(bytes), current.hash, 'accepted content hash mismatch: recovery unavailable');
    const temporary = path.join(folder, 'installing');
    fs.writeFileSync(temporary, bytes);
    if (fault === 'tree-capacity') throw Object.assign(new Error('injected ENOSPC after SQL commit'), { code: 'ENOSPC' });
    flush(temporary);
    boundary('tree-staged', fault);
    fs.renameSync(temporary, live);
  }
  flush(folder);
  boundary('tree', fault);
}
function apply(root, input, fault) {
  // The harness is the sole logical writer, including materialization and recovery.
  materialize(root);
  const meta = stage(root, input, fault);
  const outcome = json(`SELECT submit(${literal(meta)});\n${fault === 'rollback' ? 'SELECT 1/0;' : ''}`);
  boundary('commit', fault);
  materialize(root, fault);
  process.stdout.write(JSON.stringify(outcome) + '\n');
  boundary('ack', fault);
}
function child(root, input, fault = '') {
  return spawnSync(process.execPath, [script, '--child', root, JSON.stringify(input), fault], { encoding: 'utf8' });
}
function submit(root, input) {
  const result = child(root, input);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
function sqlConcurrent(meta) {
  return new Promise((resolve, reject) => {
    const child = spawn(sqlCommand, sqlArgs);
    let stdout = '', stderr = '';
    child.stdout.on('data', (bytes) => { stdout += bytes; });
    child.stderr.on('data', (bytes) => { stderr += bytes; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(stderr));
      else resolve(JSON.parse(stdout));
    });
    child.stdin.end(prefix + `SELECT submit(${literal(meta)});`);
  });
}

export { container, containerCli, sqlCommand, sqlArgs, prefix, sql, json, literal, hash, request, submit, store, flush };

const main = process.argv[1] && path.resolve(process.argv[1]) === script;
if (main && process.argv[2] === '--child') {
  apply(process.argv[3], JSON.parse(process.argv[4]), process.argv[5]);
} else if (main) {
  assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway', 'refuse a container without the scratch label');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'os-sync-PROTOTYPE-hub-'));
  let ownsSchema = false;
  const pass = (message) => console.log(`PASS ${message}`);
  const live = () => fs.existsSync(path.join(root, 'atlas/note.md')) ? read(path.join(root, 'atlas/note.md')) : null;
  function reset() {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    sql(read(new URL('./hub-commit.sql', import.meta.url)));
    ownsSchema = true;
    for (const name of ['atlas', 'objects']) {
      const folder = path.join(root, name);
      fs.rmSync(folder, { recursive: true, force: true });
      fs.mkdirSync(folder);
    }
    flush(root);
    assert.equal(submit(root, request('seed', 0, 'A')).revision, 1);
  }
  function retained(body) {
    assert.equal(read(path.join(root, 'objects', hash(body))), body);
  }
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(),
      postgres: sql('SELECT version();'), fsync: sql('SHOW fsync;'), synchronous_commit: sql('SHOW synchronous_commit;') }));
    reset();
    const b = request('writer-b', 1, 'B');
    const c = request('writer-c', 1, 'C');
    assert.equal(submit(root, b).kind, 'accepted');
    assert.equal(submit(root, c).kind, 'conflict');
    const beforeRetry = snapshot();
    assert.deepEqual(submit(root, c), lookup(c.id));
    assert.deepEqual(snapshot(), beforeRetry);
    assert.equal(live(), 'B');
    retained('A'); retained('B'); retained('C');
    assert.equal(submit(root, request('writer-d', 2, 'D')).revision, 3);
    const afterLaterEdit = snapshot();
    assert.deepEqual(submit(root, b), lookup(b.id));
    assert.deepEqual(snapshot(), afterLaterEdit);
    assert.equal(live(), 'D');
    assert.equal(submit(root, request('stale-review', 2, 'C', c.id)).kind, 'conflict');
    assert.equal(live(), 'D');
    assert.equal(snapshot().conflicts.length, 2);
    assert(snapshot().conflicts.every((item) => item.resolved_at === null));
    assert.equal(submit(root, request('fresh-review', 3, 'C', c.id)).revision, 4);
    assert.equal(submit(root, request('closed-review', 4, 'D', c.id)).kind, 'conflict');
    assert.equal(live(), 'C');
    const beforeReuse = snapshot();
    const reused = child(root, request('writer-b', 1, 'different bytes'));
    assert.notEqual(reused.status, 0);
    assert.match(reused.stderr, /operation identity reused/);
    assert.equal(reused.stdout, '');
    assert.deepEqual(snapshot(), beforeReuse);
    pass('stale edits and stale/closed reviews preserve candidates; duplicate conflict retries and changed-input rejection');

    // The SQL admission boundary is concurrent; tree publication remains single-writer.
    reset();
    const outcomes = await Promise.all([sqlConcurrent(stage(root, b)), sqlConcurrent(stage(root, c))]);
    assert.deepEqual(outcomes.map((o) => o.kind).sort(), ['accepted', 'conflict']);
    materialize(root);
    assert.equal(snapshot().revisions.length, 2);
    retained('B'); retained('C');
    pass('two concurrent SQL submissions with the same base produce one accepted edit and one retained conflict');
    reset();
    const retryMeta = stage(root, b);
    const retries = await Promise.all([sqlConcurrent(retryMeta), sqlConcurrent(retryMeta)]);
    assert.deepEqual(retries[0], retries[1]);
    assert.equal(snapshot().revisions.length, 2);
    materialize(root);
    pass('concurrent same-request retries create one revision and one receipt');

    for (const operation of ['edit', 'delete', 'conflict']) {
      for (const point of ['bytes', 'commit', 'tree-staged', 'tree', 'ack']) {
        if (operation === 'delete' && point === 'tree-staged') continue;
        reset();
        if (operation === 'conflict') submit(root, b);
        const input = operation === 'delete' ? request('deletion', 1, null) : operation === 'conflict' ? c : b;
        const before = snapshot();
        const killed = child(root, input, point);
        assert.equal(killed.signal, 'SIGKILL', killed.stderr);
        assert.equal(killed.stdout.length > 0, point === 'ack');
        if (point === 'bytes') assert.deepEqual(snapshot(), before);
        else assert.notEqual(lookup(input.id), null);
        materialize(root);
        const outcome = submit(root, input);
        assert.equal(outcome.kind, operation === 'conflict' ? 'conflict' : 'accepted');
        const after = snapshot();
        assert.deepEqual(submit(root, input), outcome);
        assert.deepEqual(snapshot(), after);
        assert.equal(live(), operation === 'delete' ? null : 'B');
        assert.equal(after.revisions.length, 2);
        if (operation === 'conflict') { assert.equal(after.conflicts.length, 1); retained('C'); }
        retained('A');
        if (operation !== 'delete') retained('B');
        pass(`${operation}: SIGKILL at ${point}, recovery and lost-response retry yield one outcome`);
      }
    }

    for (const fault of ['capacity', 'corrupt-transfer', 'rollback']) {
      reset();
      const before = snapshot();
      const failed = child(root, b, fault);
      assert.notEqual(failed.status, 0);
      assert.equal(failed.stdout, '');
      assert.match(failed.stderr, fault === 'capacity' ? /ENOSPC/ : fault === 'rollback' ? /division by zero/ : /transfer hash mismatch/);
      assert.deepEqual(snapshot(), before);
      assert.equal(live(), 'A');
      assert.equal(submit(root, b).revision, 2);
      pass(`${fault}: no receipt, revision or acknowledgement; same request succeeds after repair`);
    }

    reset();
    const unpublished = child(root, b, 'tree-capacity');
    assert.notEqual(unpublished.status, 0);
    assert.match(unpublished.stderr, /ENOSPC after SQL commit/);
    assert.equal(unpublished.stdout, '');
    assert.equal(lookup(b.id).revision, 2);
    assert.equal(live(), 'A');
    assert.equal(submit(root, b).revision, 2);
    assert.equal(snapshot().revisions.length, 2);
    assert.equal(live(), 'B');
    pass('postcommit tree failure is not rejection: recover the existing revision before acknowledging');

    reset();
    assert.equal(child(root, b, 'commit').signal, 'SIGKILL');
    const accepted = snapshot();
    fs.writeFileSync(path.join(root, 'objects', hash('B')), 'corrupt');
    const corrupt = child(root, b);
    assert.notEqual(corrupt.status, 0);
    assert.match(corrupt.stderr, /accepted content hash mismatch/);
    assert.equal(corrupt.stdout, '');
    assert.deepEqual(snapshot(), accepted);
    assert.equal(live(), 'A');
    fs.writeFileSync(path.join(root, 'objects', hash('B')), 'B');
    flush(path.join(root, 'objects', hash('B')));
    assert.equal(submit(root, b).revision, 2);
    assert.equal(live(), 'B');
    pass('damaged committed bytes block recovery/acknowledgement; restored bytes recover the existing outcome');

    for (const first of ['edit', 'delete']) {
      reset();
      submit(root, first === 'delete' ? request('delete-first', 1, null) : b);
      const candidate = first === 'delete' ? c : request('delete-second', 1, null);
      assert.equal(submit(root, candidate).kind, 'conflict');
      assert.equal(live(), first === 'delete' ? null : 'B');
      assert.equal(snapshot().conflicts[0].request.hash, first === 'delete' ? hash('C') : null);
      if (first === 'delete') retained('C');
    }
    pass('delete/edit in either order preserves the accepted state and competing edit/deletion intent');
    console.log('PASS bounded hub checks only; no power-loss, replica, automatic-GC or snapshot/feed certification');
  } finally {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    fs.rmSync(root, { recursive: true, force: true });
  }
}
