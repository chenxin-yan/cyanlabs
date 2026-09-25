// THROWAWAY: one-file reconciliation decisions, not a live-editor-safe replica installer.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { container, sql, json, literal, hash, request, submit } from './hub-commit.mjs';

const script = fileURLToPath(import.meta.url);
const read = (file) => fs.readFileSync(file, 'utf8');
const current = () => json('SELECT row_to_json(h) FROM head h;');
const receipt = (id) => json(`SELECT coalesce((SELECT outcome FROM receipts WHERE id = ${literal(id)} #>> '{}'), 'null'::jsonb);`);
const rootIdentity = (folder) => { const s = fs.statSync(folder); return `${s.dev}:${s.ino}`; };
const digest = (body) => body === null ? null : hash(body);

// The observation is a quiescent synthetic capture, NOT evidence that a watcher can capture safely.
function plan(state, observation, remote, pending) {
  if (!observation.root || !observation.complete) return { kind: 'hold', reason: 'unhealthy-scan' };
  // ponytail: one frozen request fences later proposals; a real replica needs an ordered outbox.
  // An independently retained outbox survives loss of the comparison baseline.
  if (pending) {
    if (pending.hub !== observation.hub || pending.root !== observation.root) {
      return { kind: 'hold', reason: 'identity-mismatch' };
    }
    if (pending.request.expected > remote.revision) return { kind: 'hold', reason: 'regressive-hub' };
    return { kind: 'retry', request: pending.request };
  }
  if (!state) return { kind: 'review', reason: 'missing-baseline' };
  if (state.hub !== observation.hub || state.root !== observation.root) {
    return { kind: 'hold', reason: 'identity-mismatch' };
  }
  if (state.base.revision > remote.revision) return { kind: 'hold', reason: 'regressive-hub' };
  const localHash = digest(observation.body);
  if (localHash === remote.hash) return { kind: 'equal' };
  if (localHash === state.base.hash) return { kind: 'pull-needed' };
  return { kind: 'propose', expected: state.base.revision, body: observation.body };
}

if (process.argv[2] === '--plan') {
  // Parsing fails closed: a corrupt journal is not an empty baseline.
  const state = fs.existsSync(process.argv[3]) ? JSON.parse(read(process.argv[3])) : null;
  const pendingFile = path.join(path.dirname(process.argv[3]), 'pending-request.json');
  const pending = fs.existsSync(pendingFile) ? JSON.parse(read(pendingFile)) : null;
  console.log(JSON.stringify(plan(state, JSON.parse(process.argv[4]), JSON.parse(process.argv[5]), pending)));
} else {
  assert.equal(spawnSync('docker', ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway', 'refuse a container without the scratch label');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'os-sync-PROTOTYPE-offline-'));
  const replica = path.join(root, 'replica');
  const stateFile = path.join(root, 'replica-state.json');
  const pendingFile = path.join(root, 'pending-request.json');
  let ownsSchema = false;
  const live = () => fs.existsSync(path.join(replica, 'note.md')) ? read(path.join(replica, 'note.md')) : null;
  function local(body) {
    if (body === null) fs.rmSync(path.join(replica, 'note.md'), { force: true });
    else fs.writeFileSync(path.join(replica, 'note.md'), body);
  }
  function save(state, file = stateFile) {
    const temporary = file + '.next';
    fs.writeFileSync(temporary, JSON.stringify(state));
    const fd = fs.openSync(temporary, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
    const dir = fs.openSync(root, 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  }
  const state = () => JSON.parse(read(stateFile));
  const observation = () => ({ hub: 'synthetic-hub', root: rootIdentity(replica), complete: true, body: live() });
  function runPlan(overrides = {}, remote = current()) {
    const result = spawnSync(process.execPath, [script, '--plan', stateFile,
      JSON.stringify({ ...observation(), ...overrides }), JSON.stringify(remote)], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  function reset() {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    sql(read(new URL('./hub-commit.sql', import.meta.url)));
    ownsSchema = true;
    for (const name of ['atlas', 'objects', 'replica']) {
      fs.rmSync(path.join(root, name), { recursive: true, force: true });
      fs.mkdirSync(path.join(root, name));
    }
    submit(root, request('seed', 0, 'A'));
    local('A');
    fs.rmSync(pendingFile, { force: true });
    save({ hub: 'synthetic-hub', root: rootIdentity(replica), base: current() });
  }
  function expireA() {
    assert.notEqual(current().hash, hash('A'));
    assert.equal(sql(`SELECT count(*) FROM conflicts WHERE resolved_at IS NULL AND request->>'hash' = '${hash('A')}';`), '0');
    // Explicit expiry fixture, not a GC implementation or a wall-clock retention test.
    fs.unlinkSync(path.join(root, 'objects', hash('A')));
    assert.equal(sql('SELECT count(*) FROM revisions WHERE revision = 1;'), '1');
    assert.notEqual(receipt('seed'), null);
  }
  function propose(id) {
    const decision = runPlan();
    assert.equal(decision.kind, 'propose');
    const pending = request(id, decision.expected, decision.body);
    save({ hub: state().hub, root: state().root, request: pending }, pendingFile);
    return pending;
  }
  function retry() {
    const decision = runPlan();
    assert.equal(decision.kind, 'retry');
    return submit(root, decision.request);
  }
  const counts = () => sql('SELECT (SELECT count(*) FROM revisions), (SELECT count(*) FROM receipts), (SELECT count(*) FROM conflicts);');
  const pass = (message) => console.log(`PASS ${message}`);
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(), postgres: sql('SELECT version();') }));
    reset();
    submit(root, request('remote-delete', 1, null));
    expireA();
    const deleted = current();
    const before = counts();
    assert.equal(runPlan().kind, 'pull-needed');
    assert.equal(live(), 'A');
    assert.deepEqual(current(), deleted);
    assert.equal(counts(), before);
    pass('unchanged offline A after hub deletion and byte expiry is not uploaded or destroyed; pull remains unimplemented');

    local('C');
    const stale = propose('offline-edit');
    assert.equal(stale.expected, 1);
    assert.equal(retry().kind, 'conflict');
    assert.deepEqual(current(), deleted);
    assert.equal(read(path.join(root, 'objects', hash('C'))), 'C');
    assert.equal(live(), 'C');
    const conflicted = counts();
    assert.equal(retry().kind, 'conflict');
    assert.equal(counts(), conflicted);
    assert(!fs.existsSync(path.join(root, 'objects', hash('A'))));
    pass('changed offline C becomes one preserved conflict against the tombstone, without needing expired base bytes');

    reset();
    local(null);
    submit(root, request('remote-edit', 1, 'B'));
    expireA();
    const deletion = propose('offline-delete');
    assert.equal(deletion.body, null);
    assert.equal(retry().kind, 'conflict');
    assert.equal(current().hash, hash('B'));
    assert.equal(json("SELECT request FROM conflicts WHERE id = 'offline-delete';").hash, null);
    pass('a healthy offline deletion against a newer edit preserves deletion intent and accepted B');

    reset();
    local(null);
    propose('healthy-delete');
    assert.equal(retry().kind, 'accepted');
    assert.equal(current().hash, null);
    pass('complete scan with a trusted unchanged base can submit a conditional deletion');

    reset();
    local('C');
    const candidate = propose('unsubmitted');
    assert.equal(receipt(candidate.id), null);
    assert.equal(retry().kind, 'accepted');
    const submitted = counts();
    assert.equal(retry().kind, 'accepted');
    assert.equal(counts(), submitted);
    pass('frozen pending request survives process restart before submission and retries once');

    reset();
    local('C');
    const surviving = propose('baseline-lost-pending');
    local('D');
    fs.unlinkSync(stateFile);
    submit(root, request('remote-delete', 1, null));
    expireA();
    assert.deepEqual(runPlan().request, surviving);
    assert.equal(runPlan({}, { revision: 0, hash: null }).reason, 'regressive-hub');
    assert.equal(retry().kind, 'conflict');
    assert.equal(read(path.join(root, 'objects', hash('C'))), 'C');
    assert.equal(live(), 'D');
    assert.equal(current().hash, null);
    assert.equal(runPlan({ hub: 'different-hub' }).kind, 'hold');
    pass('baseline loss leaves the separate outbox retryable; frozen C and newer working D both survive');

    reset();
    local('B');
    const lostResponse = propose('lost-response');
    assert.equal(submit(root, lostResponse).revision, 2);
    local('C');
    submit(root, request('remote-delete', 2, null));
    expireA();
    fs.unlinkSync(path.join(root, 'objects', hash('B')));
    const beforeRecovery = counts();
    const recovered = receipt(lostResponse.id);
    assert.equal(recovered.revision, 2);
    assert.equal(retry().revision, 2);
    assert.equal(counts(), beforeRecovery);
    assert.equal(current().hash, null);
    assert.equal(live(), 'C');
    assert.equal(JSON.parse(read(pendingFile)).request.body, 'B');
    pass('lost acknowledgement after later deletion/byte expiry returns the old receipt, not resurrection or a rewritten request; newer local C survives');

    reset();
    submit(root, request('remote-delete', 1, null));
    expireA();
    fs.unlinkSync(stateFile);
    for (const body of ['A', 'C', null]) {
      local(body);
      const hubBefore = counts();
      assert.deepEqual(runPlan(), { kind: 'review', reason: 'missing-baseline' });
      assert.equal(live(), body);
      assert.equal(counts(), hubBefore);
      assert.equal(current().hash, null);
    }
    pass('lost bookkeeping with old, edited or absent local content never infers upload/deletion against a hub tombstone');

    submit(root, request('reviewed-create', 2, 'B'));
    for (const body of ['C', null, 'B']) {
      local(body);
      assert.equal(runPlan().kind, 'review');
      assert.equal(current().hash, hash('B'));
      assert.equal(live(), body);
    }
    pass('missing baseline requires review even when the hub has content or the bytes match; equality does not recreate lost provenance');

    reset();
    local(null);
    for (const observation of [{ root: null }, { complete: false }, { root: 'replacement-root' }, { hub: 'different-hub' }]) {
      assert.equal(runPlan(observation).kind, 'hold');
      assert.equal(current().hash, hash('A'));
    }
    assert.equal(runPlan({}, { revision: 0, hash: null }).reason, 'regressive-hub');
    fs.writeFileSync(stateFile, '{broken');
    const corrupt = spawnSync(process.execPath, [script, '--plan', stateFile,
      JSON.stringify(observation()), JSON.stringify(current())], { encoding: 'utf8' });
    assert.notEqual(corrupt.status, 0);
    assert.match(corrupt.stderr, /SyntaxError/);
    assert.equal(corrupt.stdout, '');
    pass('missing/replaced roots, incomplete scans, wrong hub, regressive revisions and malformed state stop reconciliation');

    reset();
    local('C');
    const raced = propose('stale-after-plan');
    submit(root, request('remote-after-plan', 1, 'B'));
    assert.equal(raced.expected, 1);
    assert.equal(retry().kind, 'conflict');
    assert.equal(current().hash, hash('B'));
    assert.equal(live(), 'C');
    pass('remote change after capture cannot rebase the local proposal silently; original expected revision still gates commit');

    reset();
    submit(root, request('remote-delete', 1, null));
    expireA();
    fs.unlinkSync(stateFile);
    local('C');
    assert.equal(runPlan().kind, 'review');
    const reviewed = request('explicit-review', current().revision, live());
    submit(root, request('racing-create', 2, 'D'));
    assert.equal(submit(root, reviewed).kind, 'conflict');
    assert.equal(current().hash, hash('D'));
    assert.equal(read(path.join(root, 'objects', hash('C'))), 'C');
    pass('explicit state-lost recovery proposal is conditional on the reviewed revision, not force-upload permission');

    reset();
    local('B');
    submit(root, request('remote-same', 1, 'B'));
    const equalBefore = counts();
    assert.equal(runPlan().kind, 'equal');
    assert.equal(counts(), equalBefore);
    pass('trusted baseline with byte-identical local/hub outcomes needs no new mutation');

    reset();
    local('B');
    const pruning = propose('pruned-receipt');
    const original = submit(root, pruning);
    sql("DELETE FROM receipts WHERE id = 'pruned-receipt';");
    const changedOutcome = retry();
    assert.equal(original.kind, 'accepted');
    assert.equal(changedOutcome.kind, 'conflict');
    assert.notDeepEqual(changedOutcome, original);
    pass('negative control: pruning a retry receipt changes an accepted outcome into a new conflict; byte retention must not govern receipts');
    console.log('PASS bounded offline decision checks only; no automatic reset/install, native safety, GC or metadata-expiry certification');
  } finally {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    fs.rmSync(root, { recursive: true, force: true });
  }
}
