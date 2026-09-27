// THROWAWAY: one explicit subtree, serialized real-files/Postgres hub and synthetic replica.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { container, containerCli, sql, json, literal, hash, store, flush } from './hub-commit.mjs';
import { capture, location, subtree, decide, publish, submit } from './directory-safety.mjs';

const script = fileURLToPath(import.meta.url);
const folder = path.dirname(script);
const python = path.join(folder, 'directory-delete.py');
const at = (root, name) => path.join(root, name);
const load = (root, name) => JSON.parse(fs.readFileSync(at(root, name), 'utf8'));
function save(root, name, value) {
  const temporary = at(root, `${name}.next`);
  fs.writeFileSync(temporary, JSON.stringify(value));
  flush(temporary);
  fs.renameSync(temporary, at(root, name));
  flush(root);
}
function checkpoint(point, fault) {
  if (point === fault) process.kill(process.pid, 'SIGKILL');
}
function repair(hub, fault) {
  const { tree } = capture();
  const staging = at(hub, 'staging'), previous = at(hub, 'previous'), atlas = at(hub, 'atlas');
  // Only this private, single-writer hub owns these generated trees; never use this on a replica.
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging);
  const directories = new Set([staging]);
  for (const [id, entry] of Object.entries(tree)) {
    if (entry.deleted || id === 'root') continue;
    const relative = location(tree, id).map((part) => part[2]).reverse().filter(Boolean).join('/');
    const target = at(staging, relative);
    fs.mkdirSync(entry.kind === 'dir' ? target : path.dirname(target), { recursive: true });
    for (let dir = entry.kind === 'dir' ? target : path.dirname(target); dir !== staging; dir = path.dirname(dir)) directories.add(dir);
    if (entry.kind === 'file') {
      const bytes = fs.readFileSync(at(hub, `objects/${entry.hash}`));
      assert.equal(hash(bytes), entry.hash, 'accepted content hash mismatch');
      fs.writeFileSync(target, bytes);
      flush(target);
    }
  }
  for (const dir of [...directories].sort((a, b) => b.length - a.length)) flush(dir);
  if (fault === 'tree-capacity') throw new Error('injected ENOSPC after metadata commit');
  checkpoint('staged', fault);
  if (fs.existsSync(atlas)) {
    fs.rmSync(previous, { recursive: true, force: true });
    fs.renameSync(atlas, previous);
    flush(hub);
  }
  checkpoint('displaced', fault);
  fs.renameSync(staging, atlas);
  flush(hub);
  checkpoint('published', fault);
  fs.rmSync(previous, { recursive: true, force: true });
  flush(hub);
}
function hubApply(hub, request, encoded, fault) {
  repair(hub);
  if (request.hash !== undefined) {
    assert.equal(store(hub, Buffer.from(encoded, 'base64'), fault), request.hash, 'candidate digest mismatch');
  }
  checkpoint('bytes', fault);
  let outcome;
  if (fault === 'rollback') {
    const before = capture();
    outcome = publish(request, before, decide(before.tree, request), true);
  } else outcome = submit(request);
  checkpoint('commit', fault);
  repair(hub, fault);
  return outcome;
}
function hubChild(hub, request, bytes = '', fault = '') {
  return spawnSync(process.execPath, [script, '--hub', hub, JSON.stringify(request), bytes, fault], { encoding: 'utf8' });
}
function result(child) {
  if (child.signal === 'SIGKILL') process.kill(process.pid, 'SIGKILL');
  assert.equal(child.status, 0, child.stderr);
  return child.stdout.trim();
}
function local(replica, action = 'apply', now = 0, fault = '') {
  return result(spawnSync('python3', ['-B', python, '--worker', replica, action, String(now), fault],
    { encoding: 'utf8', env: { ...process.env, SYNC_PROTOTYPE_NODE: process.execPath } }));
}
function deliver(replica, hub, fault) {
  const state = at(replica, 'state');
  const request = load(state, 'request.json');
  let outcome;
  if (fs.existsSync(at(state, 'admission.json'))) outcome = load(state, 'admission.json');
  else {
    outcome = JSON.parse(result(hubChild(hub, request, '', fault?.startsWith('hub-') ? fault.slice(4) : '')));
    checkpoint('response', fault);
    save(state, 'admission.json', outcome);
  }
  checkpoint('admission-recorded', fault);
  if (outcome.kind !== 'accepted') return 'admission-conflict';
  save(state, 'delivery.json', { id: request.id, generation: outcome.generation });
  checkpoint('delivery-recorded', fault);
  return local(replica, 'apply', 0, fault?.startsWith('replica-') ? fault.slice(8) : '');
}
function recoverCandidates(replica, hub, fault) {
  const state = at(replica, 'state');
  const outcomes = load(state, 'outcomes.json');
  for (const candidate of load(state, 'outbox.json')) {
    const request = { id: candidate.id, op: 'edit', entry: candidate.entry,
      expected: candidate.expected, hash: hash(Buffer.from(candidate.body, 'base64')) };
    let entry = outcomes[request.id];
    if (entry) assert.deepEqual(entry.request, request, 'frozen request changed');
    else outcomes[request.id] = entry = { request, outcome: null, settled: false };
    if (!entry.outcome) {
      entry.outcome = JSON.parse(result(hubChild(hub, request, candidate.body,
        fault?.startsWith('hub-') ? fault.slice(4) : '')));
      checkpoint('response', fault);
      save(state, 'outcomes.json', outcomes);
    }
    checkpoint('outcome-recorded', fault);
    assert.equal(entry.outcome.kind, 'conflict', 'deleted descendants must remain conflicts');
    // Conflict outcomes never advance the delivered subtree baseline or resurrect local files.
    entry.settled = true;
    save(state, 'outcomes.json', outcomes);
    checkpoint('settled', fault);
  }
  return 'settled';
}

export { repair };

const main = process.argv[1] && path.resolve(process.argv[1]) === script;
if (main && process.argv[2] === '--hub') {
  const [hub, request, bytes, fault] = process.argv.slice(3);
  console.log(JSON.stringify(hubApply(hub, JSON.parse(request), bytes, fault)));
} else if (main && process.argv[2] === '--worker') {
  const [action, replica, hub, fault] = process.argv.slice(3);
  assert(path.basename(replica).startsWith('os-sync-PROTOTYPE-tree-delete-'));
  console.log(action === 'deliver' ? deliver(replica, hub, fault) : recoverCandidates(replica, hub, fault));
} else if (main) {
  assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway');
  const root = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-subtree-'));
  const hub = at(root, 'hub');
  const replicas = [];
  let ownsSchema = false;
  const pass = (message) => console.log(`PASS ${message}`);
  const state = (replica) => at(replica, 'state');
  const counts = () => sql("SELECT (SELECT count(*) FROM directory_revisions), (SELECT count(*) FROM receipts), (SELECT count(*) FROM receipts WHERE outcome->>'kind' = 'conflict');");
  const receipt = (id) => json(`SELECT row_to_json(r) FROM receipts r WHERE id = ${literal(id)} #>> '{}';`);
  const call = (replica, action = 'deliver', fault = '') => spawnSync(process.execPath,
    [script, '--worker', action, replica, hub, fault], { encoding: 'utf8' });
  const run = (replica, action = 'deliver') => { const r = call(replica, action); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const crash = (replica, action, fault) => { const r = call(replica, action, fault); assert.equal(r.signal, 'SIGKILL', r.stderr); };
  function submitHub(request, body = '', fault = '') {
    const r = hubChild(hub, request, Buffer.from(body).toString('base64'), fault);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }
  function reset() {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    sql(fs.readFileSync(at(folder, 'directory-state.sql'), 'utf8'));
    ownsSchema = true;
    fs.rmSync(hub, { recursive: true, force: true });
    fs.mkdirSync(at(hub, 'objects'), { recursive: true });
    flush(hub); flush(root);
    const node = (parent, name, kind, content = 0, body = null) => ({ parent, name, kind, content, place: 0,
      hash: body === null ? null : store(hub, body), deleted: false });
    const tree = { root: node(null, '', 'dir'), project: node('root', 'Project', 'dir'), sub: node('project', 'nested', 'dir'),
      note: node('project', 'a.md', 'file', 2, 'base-a'), duplicate: node('sub', 'b.md', 'file', 4, 'base-b'),
      other: node('root', 'other.md', 'file', 3, 'outside') };
    sql(`UPDATE directory_state SET generation = 10, tree = ${literal(tree)};
      INSERT INTO directory_revisions SELECT generation, tree FROM directory_state;`);
    repair(hub);
    const made = spawnSync('python3', ['-B', '-c', "import importlib; print(importlib.import_module('directory-delete').fixture())"],
      { cwd: folder, encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);
    const replica = made.stdout.trim();
    replicas.push(replica);
    fs.writeFileSync(at(replica, 'atlas/other.md'), 'outside');
    const baseline = { ...load(state(replica), 'baseline.json'), revision: 10 };
    const review = load(state(replica), 'reviewed.json');
    const request = { id: 'delete-project', op: 'delete', entry: 'project', expected: subtree(tree, 'project') };
    review.before = baseline;
    review.operation = request.id;
    for (const [name, item] of Object.entries(review.entries)) {
      const entry = tree[item.entry];
      assert.equal(location(tree, item.entry).map((part) => part[2]).reverse().filter(Boolean).join('/'), name);
      assert.equal(review.tree[name][2], entry.hash);
      item.expected = entry.content;
    }
    save(state(replica), 'baseline.json', baseline);
    save(state(replica), 'reviewed.json', review);
    save(state(replica), 'request.json', request);
    save(state(replica), 'outcomes.json', {});
    fs.unlinkSync(at(state(replica), 'delivery.json'));
    flush(state(replica));
    return replica;
  }
  const edit = (id, entry, body) => ({ id, op: 'edit', entry, expected: capture().tree[entry].content, hash: hash(body) });
  const held = (replica, index) => at(state(replica), `file-${index}/held`);
  const assertDeleted = (replica) => {
    assert(!fs.existsSync(at(hub, 'atlas/Project')) && !fs.existsSync(at(replica, 'atlas/Project')));
    assert.equal(fs.readFileSync(at(replica, 'atlas/other.md'), 'utf8'), 'outside');
    assert(capture().tree.project.deleted && capture().tree.note.deleted && capture().tree.duplicate.deleted);
  };
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(), containerCli,
      postgres: sql('SELECT version();'), fsync: sql('SHOW fsync;'), synchronous_commit: sql('SHOW synchronous_commit;') }));
    {
      const replica = reset();
      assert.equal(local(replica), 'admission-pending');
      assert.equal(run(replica), 'deleted');
      assertDeleted(replica);
      fs.writeFileSync(held(replica, 0), 'edit-a');
      fs.writeFileSync(held(replica, 1), Buffer.from([0, 255, 1]));
      assert.equal(local(replica, 'collect', 1), 'captured,captured');
      assert.deepEqual(load(state(replica), 'outbox.json').map((c) => c.expected), [2, 4], 'capture must keep per-entry content versions');
      assert.equal(run(replica, 'candidates'), 'settled');
      assert.equal(local(replica, 'collect', 11), 'retired,retired');
      const before = counts();
      assert.equal(run(replica, 'candidates'), 'settled');
      assert.equal(counts(), before);
      assert.equal(before, '2|3|2');
      for (const candidate of load(state(replica), 'outbox.json')) {
        const r = receipt(candidate.id);
        assert.equal(r.outcome.reason, 'entry-deleted');
        assert.deepEqual(fs.readFileSync(at(hub, `objects/${r.request.hash}`)), Buffer.from(candidate.body, 'base64'));
      }
      assertDeleted(replica);
      pass('real accepted subtree deletion plus two durable SQL conflicts: original content versions, binary bytes, stable replay and no resurrection');
    }
    for (const change of ['edit', 'create']) {
      const replica = reset();
      const request = change === 'edit' ? edit('remote-edit', 'note', 'remote') :
        { id: 'remote-create', op: 'create', entry: 'new', parent: 'sub', name: 'new.md', hash: hash('remote'), to: location(capture().tree, 'sub') };
      submitHub(request, 'remote');
      assert.equal(run(replica), 'admission-conflict');
      assert.equal(load(state(replica), 'admission.json').reason, 'changed-subtree');
      assert(fs.existsSync(at(replica, 'atlas/Project/a.md')));
      assert(!fs.existsSync(at(state(replica), 'intent.json')));
      assert.equal(load(state(replica), 'baseline.json').revision, 10);
      pass(`concurrent descendant ${change} rejects the original subtree request before replica displacement`);
    }
    {
      const replica = reset();
      submitHub(edit('unrelated', 'other', 'new outside'), 'new outside');
      assert.equal(run(replica), 'deleted');
      assert.equal(load(state(replica), 'baseline.json').revision, 12, 'delivery must use the accepted generation, not baseline plus one');
      assert.equal(fs.readFileSync(at(hub, 'atlas/other.md'), 'utf8'), 'new outside');
      assertDeleted(replica);
      pass('unrelated hub commit preserves reviewed subtree validity; delivery uses its actual accepted generation and leaves unrelated local bytes alone');
    }
    for (const fault of ['hub-bytes', 'hub-commit', 'hub-staged', 'hub-displaced', 'hub-published', 'response',
                         'admission-recorded', 'delivery-recorded', 'replica-leaf-displaced', 'replica-baseline', 'replica-complete']) {
      const replica = reset();
      crash(replica, 'deliver', fault);
      assert.equal(run(replica), 'deleted');
      assert.equal(run(replica), 'deleted');
      assert.equal(counts(), '2|1|0');
      assert.equal(load(state(replica), 'baseline.json').revision, 11);
      assertDeleted(replica);
      pass(`${fault}: fresh-process recovery keeps one accepted subtree operation and completes the same delivery`);
    }
    {
      const replica = reset();
      crash(replica, 'deliver', 'hub-commit');
      submitHub(edit('new-head', 'other', 'later'), 'later');
      fs.unlinkSync(at(hub, `objects/${hash('base-a')}`));
      fs.unlinkSync(at(hub, `objects/${hash('base-b')}`));
      assert.equal(run(replica), 'deleted');
      assert.equal(load(state(replica), 'admission.json').generation, 11);
      assert.equal(load(state(replica), 'baseline.json').revision, 11);
      assert.equal(capture().generation, 12);
      assert.equal(counts(), '3|2|0');
      pass('lost deletion reply after a newer head and old-byte expiry recovers its original receipt, not a refreshed operation');
    }
    for (const fault of ['hub-bytes', 'hub-commit', 'response', 'outcome-recorded', 'settled']) {
      const replica = reset();
      assert.equal(run(replica), 'deleted');
      fs.writeFileSync(held(replica, 0), 'first');
      assert.equal(local(replica, 'collect', 1), 'captured,waiting');
      const frozen = load(state(replica), 'outbox.json')[0];
      crash(replica, 'candidates', fault);
      if (fault === 'hub-commit') {
        assert.equal(receipt(frozen.id).outcome.kind, 'conflict');
        assert(fs.existsSync(at(hub, `objects/${hash('first')}`)), 'committed conflict must have durable candidate bytes');
        assert.equal(fs.readFileSync(at(hub, `objects/${hash('first')}`), 'utf8'), 'first');
      }
      fs.writeFileSync(held(replica, 0), 'second');
      assert.equal(local(replica, 'collect', 2), 'captured,waiting');
      assert.deepEqual(load(state(replica), 'outbox.json')[0], frozen);
      assert.equal(run(replica, 'candidates'), 'settled');
      assert.equal(counts(), '2|3|2');
      assert.equal(local(replica, 'collect', 12), 'retired,retired');
      for (const candidate of load(state(replica), 'outbox.json')) {
        assert.equal(receipt(candidate.id).outcome.kind, 'conflict');
        assert.equal(receipt(candidate.id).request.expected, 2);
      }
      assertDeleted(replica);
      pass(`candidate ${fault}: uncertain first outcome and newer save remain separate frozen conflicts across restart and retirement`);
    }
    {
      const replica = reset();
      crash(replica, 'deliver', 'hub-commit');
      fs.unlinkSync(at(state(replica), 'baseline.json'));
      assert.equal(run(replica), 'baseline-review');
      assert.equal(load(state(replica), 'admission.json').kind, 'accepted');
      assert(!fs.existsSync(at(state(replica), 'baseline.json')));
      assert(fs.existsSync(at(replica, 'atlas/Project/a.md')));
      pass('a real recovered accepted receipt never reconstructs a lost replica baseline');
    }
    {
      const replica = reset();
      crash(replica, 'deliver', 'replica-leaf-displaced');
      fs.mkdirSync(at(replica, 'atlas/Project/.git'));
      fs.writeFileSync(at(replica, 'atlas/Project/.git/sentinel'), 'local Git');
      assert.equal(run(replica), 'excluded-review');
      assert.equal(local(replica, 'collect', 1000), 'pinned-delete-recovery');
      assert.equal(load(state(replica), 'baseline.json').revision, 10);
      assert.equal(load(state(replica), 'admission.json').kind, 'accepted');
      assert.equal(fs.readFileSync(held(replica, 0), 'utf8'), 'base-a');
      assert.equal(fs.readFileSync(at(replica, 'atlas/Project/.git/sentinel'), 'utf8'), 'local Git');
      pass('accepted hub deletion is not successful replica delivery when a late exclusion blocks partial application');
    }
    {
      const replica = reset();
      assert.equal(run(replica), 'deleted');
      fs.writeFileSync(held(replica, 0), 'frozen');
      assert.equal(local(replica, 'collect', 1), 'captured,waiting');
      crash(replica, 'candidates', 'hub-commit');
      fs.unlinkSync(at(state(replica), 'baseline.json'));
      assert.equal(run(replica, 'candidates'), 'settled');
      assert(!fs.existsSync(at(state(replica), 'baseline.json')));
      assert.equal(local(replica, 'collect', 1000), 'baseline-review');
      assert.equal(fs.readFileSync(held(replica, 0), 'utf8'), 'frozen');
      const candidate = load(state(replica), 'outbox.json')[0];
      const before = counts();
      const reused = { ...receipt(candidate.id).request, hash: hash('different') };
      const r = hubChild(hub, reused, Buffer.from('different').toString('base64'));
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /operation identity reused/);
      assert.equal(counts(), before);
      assert.equal(fs.readFileSync(at(hub, `objects/${hash('frozen')}`), 'utf8'), 'frozen');
      pass('baseline-lost pending work recovers its conflict without reconstruction; changed-input identity reuse cannot replace it');
    }
    for (const fault of ['capacity', 'corrupt-transfer', 'rollback']) {
      reset();
      const before = capture(), beforeCounts = counts();
      const r = hubChild(hub, edit('failed-edit', 'note', 'candidate'), Buffer.from('candidate').toString('base64'), fault);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, fault === 'capacity' ? /ENOSPC/ : fault === 'rollback' ? /division by zero/ : /transfer hash mismatch/);
      assert.deepEqual(capture(), before);
      assert.equal(counts(), beforeCounts);
      assert.equal(submitHub(edit('failed-edit', 'note', 'candidate'), 'candidate').kind, 'accepted');
      pass(`${fault}: real candidate staging/SQL failure leaves no outcome; exact retry succeeds`);
    }
    {
      const replica = reset();
      const request = load(state(replica), 'request.json');
      const r = hubChild(hub, request, '', 'tree-capacity');
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /ENOSPC after metadata commit/);
      assert.equal(r.stdout, '');
      assert.equal(receipt(request.id).outcome.kind, 'accepted');
      assert.equal(run(replica), 'deleted');
      assert.equal(counts(), '2|1|0');
      assertDeleted(replica);
      pass('postcommit publication failure is an accepted-but-unavailable operation; recovery precedes acknowledgement');
    }
    {
      const replica = reset();
      const request = edit('committed-edit', 'note', 'committed');
      const killed = hubChild(hub, request, Buffer.from('committed').toString('base64'), 'commit');
      assert.equal(killed.signal, 'SIGKILL');
      fs.writeFileSync(at(hub, `objects/${hash('committed')}`), 'damaged');
      const unavailable = hubChild(hub, request, Buffer.from('committed').toString('base64'));
      assert.notEqual(unavailable.status, 0);
      assert.match(unavailable.stderr, /accepted content hash mismatch/);
      assert.equal(unavailable.stdout, '');
      assert.equal(receipt(request.id).outcome.generation, 11);
      fs.writeFileSync(at(hub, `objects/${hash('committed')}`), 'committed');
      flush(at(hub, `objects/${hash('committed')}`));
      assert.equal(submitHub(request, 'committed').generation, 11);
      assert.equal(counts(), '2|1|0');
      assert.equal(fs.readFileSync(at(hub, 'atlas/Project/a.md'), 'utf8'), 'committed');
      assert.equal(load(state(replica), 'baseline.json').revision, 10);
      pass('corrupt committed bytes fence whole-tree publication and acknowledgement until repaired; no second revision');
    }
    console.log('PASS bounded subtree integration; no manual resolution, general reconciliation, concurrency, GC or power-loss certification');
  } finally {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    for (const replica of replicas) fs.rmSync(replica, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}
