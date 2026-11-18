// THROWAWAY: a flat, healthy replica scan -> frozen conditional batch -> real Postgres outcome.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { container, containerCli, sql, json, literal, hash, store, flush } from './hub-commit.mjs';
import { location, subtree, decide, capture, publish, submit } from './directory-safety.mjs';
import { repair } from './subtree-lifecycle.mjs';

const script = fileURLToPath(import.meta.url);
const at = (root, name) => path.join(root, name);
const load = (root, name) => JSON.parse(fs.readFileSync(at(root, name), 'utf8'));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const identity = (s) => `${s.dev}:${s.ino}`;
function save(root, name, value) {
  const temporary = at(root, `${name}.next`);
  fs.writeFileSync(temporary, JSON.stringify(value));
  flush(temporary);
  fs.renameSync(temporary, at(root, name));
  flush(root);
}
function boundary(point, fault) {
  if (point === fault) process.kill(process.pid, 'SIGKILL');
}
function rootCheck(replica, before) {
  const stat = fs.lstatSync(at(replica, 'atlas'), { bigint: true });
  assert(stat.isDirectory() && identity(stat) === before.root, 'root identity changed');
  assert.equal(hash(JSON.stringify(load(replica, 'config.json'))), before.policy, 'configuration changed: review required');
}
function inventory(replica, before, fault) {
  rootCheck(replica, before);
  const observed = {};
  const names = fs.readdirSync(at(replica, 'atlas')).sort();
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length, 'case collision');
  for (const name of names) {
    assert(!['.git', '.DS_Store'].includes(name) && !name.startsWith('._'), 'excluded content: review required');
    assert.match(name, /^[A-Za-z0-9_-]+\.md$/, 'flat ASCII fixture names only');
    const target = at(replica, `atlas/${name}`);
    const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const stat = fs.fstatSync(fd, { bigint: true });
      assert(stat.isFile(), 'flat regular-file fixture only');
      const bytes = fs.readFileSync(fd);
      const after = fs.fstatSync(fd, { bigint: true });
      assert.equal(`${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`, `${after.size}:${after.mtimeNs}:${after.ctimeNs}`, 'file changed during capture');
      assert.equal(identity(fs.lstatSync(target, { bigint: true })), identity(stat), 'file replaced during capture');
      observed[name] = { physical: identity(stat), hash: hash(bytes), body: bytes.toString('base64') };
    } finally { fs.closeSync(fd); }
    assert.notEqual(fault, 'incomplete-scan', 'injected incomplete scan');
  }
  rootCheck(replica, before);
  return observed;
}
function freeze(replica, id, approval, fault) {
  // Recover the old operation before inspecting newer working bytes or generating another proposal.
  if (fs.existsSync(at(replica, 'outbox.json'))) return { kind: 'pending-outcome' };
  const before = load(replica, 'baseline.json');
  const observed = inventory(replica, before, fault);
  if (fault === 'changed-scan') fs.appendFileSync(at(replica, Object.keys(observed).map((n) => `atlas/${n}`)[0]), '!');
  assert(same(observed, inventory(replica, before)), 'scan changed: retry required');
  const operations = [], bodies = {};
  const byName = Object.fromEntries(Object.entries(before.tree).filter(([id, e]) => id !== 'root' && !e.deleted).map(([id, e]) => [e.name, id]));
  for (const [name, entry] of Object.entries(byName)) {
    if (!observed[name]) operations.push({ op: 'delete', entry, expected: subtree(before.tree, entry) });
    else if (observed[name].hash !== before.tree[entry].hash) {
      operations.push({ op: 'edit', entry, expected: before.tree[entry].content, hash: observed[name].hash });
      bodies[observed[name].hash] = observed[name].body;
    }
  }
  for (const [name, file] of Object.entries(observed)) if (!byName[name]) {
    operations.push({ op: 'create', entry: `${id}-new-${name}`, parent: 'root', name, hash: file.hash, to: location(before.tree, 'root') });
    bodies[file.hash] = file.body;
  }
  const request = { id, operations };
  const fingerprint = hash(JSON.stringify({ before, request, observed }));
  const deletions = operations.filter((o) => o.op === 'delete').length;
  if (deletions > load(replica, 'config.json').threshold && approval !== fingerprint) return { kind: 'bulk-review', fingerprint };
  if (!operations.length) return { kind: 'unchanged' };
  let index = 0;
  for (const [digest, encoded] of Object.entries(bodies)) {
    assert.equal(store(replica, Buffer.from(encoded, 'base64'), fault), digest);
    boundary(`capture-${index++}`, fault);
  }
  save(replica, 'outbox.json', { before, request, fingerprint });
  boundary('outbox', fault);
  return { kind: 'frozen' };
}
function decideBatch(tree, request) {
  let next = tree;
  for (const operation of request.operations) {
    const decision = decide(next, operation);
    if (decision.reason) return { reason: decision.reason, operation: operation.entry };
    next = decision.tree;
  }
  return { tree: next };
}
function admit(request, fault, interleave) {
  // ponytail: one whole-tree JSON CAS for a tiny serialized fixture; not a production batch schema.
  for (let attempt = 0; attempt < 10; attempt++) {
    const before = capture();
    const decision = decideBatch(before.tree, request);
    if (attempt === 0) interleave?.();
    const outcome = publish(request, before, decision, fault === 'rollback');
    if (outcome.kind !== 'retry') return outcome;
  }
  throw new Error('metadata contention');
}
function receipt(request) {
  const row = json(`SELECT coalesce((SELECT row_to_json(r) FROM receipts r WHERE id = ${literal(request.id)} #>> '{}'), 'null'::json);`);
  if (row) assert.deepEqual(row.request, request, 'operation identity reused');
  return row?.outcome;
}
function recover(replica, hub, fault) {
  const frozen = load(replica, 'outbox.json');
  const { before, request } = frozen;
  repair(hub);
  let outcome = receipt(request);
  if (!outcome) {
    assert(same(load(replica, 'baseline.json'), before), 'baseline changed: review required');
    inventory(replica, before); // Health/exclusion gate, not permission to replace the frozen candidates.
    let index = 0;
    for (const digest of new Set(request.operations.map((o) => o.hash).filter(Boolean))) {
      const bytes = fs.readFileSync(at(replica, `objects/${digest}`));
      assert.equal(hash(bytes), digest, 'frozen candidate hash mismatch');
      assert.equal(store(hub, bytes, fault === 'second-capacity' && index === 1 ? 'capacity' : fault), digest);
      boundary(`hub-bytes-${index++}`, fault);
    }
    outcome = admit(request, fault);
    boundary('hub-commit', fault);
  }
  repair(hub, fault?.startsWith('hub-') ? fault.slice(4) : fault);
  boundary('response', fault);
  save(replica, 'outcome.json', outcome);
  boundary('outcome-recorded', fault);
  // A known outcome cannot create a missing baseline or declare a replaced local root reconciled.
  const current = load(replica, 'baseline.json');
  rootCheck(replica, before);
  if (outcome.kind === 'accepted') {
    const decision = decideBatch(before.tree, request);
    assert(decision.tree, 'accepted batch must apply to its captured baseline');
    const after = { ...before, generation: outcome.generation, tree: decision.tree };
    assert(same(current, before) || same(current, after), 'baseline changed: review required');
    save(replica, 'baseline.json', after);
    boundary('baseline-recorded', fault);
  } else assert(same(current, before), 'conflict cannot refresh baseline');
  save(replica, 'settled.json', outcome);
  boundary('settled', fault);
  return outcome;
}

export { freeze, recover, inventory, rootCheck, save, load, admit, receipt, decideBatch };

const main = process.argv[1] && path.resolve(process.argv[1]) === script;
if (main && process.argv[2] === '--worker') {
  const [action, replica, hub, fault = '', approval = ''] = process.argv.slice(3);
  assert(path.basename(replica).startsWith('os-sync-PROTOTYPE-scan-'));
  console.log(JSON.stringify(action === 'freeze' ? freeze(replica, 'scan', approval, fault) : recover(replica, hub, fault)));
} else if (main) {
  assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway');
  const root = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-scan-harness-'));
  const hub = at(root, 'hub');
  const replicas = [];
  let ownsSchema = false, groups = 0;
  const pass = (message) => { groups++; console.log(`PASS ${message}`); };
  const call = (replica, action, fault = '', approval = '') => spawnSync(process.execPath,
    [script, '--worker', action, replica, hub, fault, approval], { encoding: 'utf8', timeout: 60000 });
  const ok = (replica, action, fault = '', approval = '') => {
    const result = call(replica, action, fault, approval);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const crash = (replica, action, fault) => { const result = call(replica, action, fault); assert.equal(result.signal, 'SIGKILL', result.stderr); };
  const fail = (replica, action, fault, pattern) => {
    const result = call(replica, action, fault);
    assert.notEqual(result.status, 0); assert.match(result.stderr, pattern); assert.equal(result.stdout, '');
  };
  const counts = () => sql('SELECT (SELECT count(*) FROM directory_revisions), (SELECT count(*) FROM receipts);');
  const read = (root, name) => fs.readFileSync(at(root, name), 'utf8');
  function reset(threshold = 10) {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    sql(fs.readFileSync(new URL('./directory-state.sql', import.meta.url), 'utf8'));
    ownsSchema = true;
    fs.rmSync(hub, { recursive: true, force: true });
    fs.mkdirSync(at(hub, 'objects'), { recursive: true }); flush(hub); flush(root);
    const node = (name, content, body) => ({ parent: 'root', name, kind: 'file', content, place: 0, hash: store(hub, body), deleted: false });
    const tree = { root: { parent: null, name: '', kind: 'dir', content: 0, place: 0, hash: null, deleted: false },
      a: node('oldA.md', 2, 'same'), b: node('oldB.md', 4, 'same'), other: node('other.md', 7, 'outside') };
    sql(`UPDATE directory_state SET generation = 10, tree = ${literal(tree)};
      INSERT INTO directory_revisions SELECT generation, tree FROM directory_state;`);
    repair(hub);
    const replica = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-scan-'));
    replicas.push(replica);
    fs.mkdirSync(at(replica, 'atlas')); fs.mkdirSync(at(replica, 'objects')); flush(replica);
    for (const e of Object.values(tree)) if (e.kind === 'file') fs.copyFileSync(at(hub, `objects/${e.hash}`), at(replica, `atlas/${e.name}`));
    const config = { threshold };
    save(replica, 'config.json', config);
    save(replica, 'baseline.json', { root: identity(fs.lstatSync(at(replica, 'atlas'), { bigint: true })),
      policy: hash(JSON.stringify(config)), generation: 10, tree });
    fs.renameSync(at(replica, 'atlas/oldA.md'), at(replica, 'atlas/newA.md'));
    fs.renameSync(at(replica, 'atlas/oldB.md'), at(replica, 'atlas/newB.md'));
    fs.writeFileSync(at(replica, 'atlas/newA.md'), 'candidate-a');
    fs.writeFileSync(at(replica, 'atlas/newB.md'), Buffer.from([0, 255, 1]));
    return replica;
  }
  function frozen(replica) { assert.equal(ok(replica, 'freeze').kind, 'frozen'); return load(replica, 'outbox.json'); }
  function remote(entry, body) {
    const request = { id: `remote-${entry}`, op: 'edit', entry, expected: capture().tree[entry].content, hash: store(hub, body) };
    assert.equal(submit(request).kind, 'accepted'); repair(hub);
  }
  function accepted(replica) {
    assert.equal(counts(), '2|1');
    const t = capture().tree;
    assert(t.a.deleted && t.b.deleted);
    assert(!t['scan-new-newA.md'].deleted && !t['scan-new-newB.md'].deleted);
    assert.equal(t['scan-new-newA.md'].content, 0);
    assert.equal(read(hub, 'atlas/newA.md'), 'candidate-a');
    assert.deepEqual(fs.readFileSync(at(hub, 'atlas/newB.md')), Buffer.from([0, 255, 1]));
    assert(!fs.existsSync(at(hub, 'atlas/oldA.md')));
    assert.equal(load(replica, 'baseline.json').generation, 11);
    assert.equal(load(replica, 'settled.json').kind, 'accepted');
    assert.equal(read(hub, `objects/${hash('same')}`), 'same');
  }
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(), containerCli,
      postgres: sql('SELECT version();'), fsync: sql('SHOW fsync;'), synchronous_commit: sql('SHOW synchronous_commit;') }));
    {
      const r = reset(); frozen(r); assert.equal(ok(r, 'recover').kind, 'accepted'); accepted(r);
      assert.equal(ok(r, 'recover').generation, 11); accepted(r);
      assert.equal(json('SELECT tree FROM directory_revisions WHERE generation = 10;').a.deleted, false);
      pass('one batch, fresh destination identities, separate retained old history, binary bytes and stable replay');
    }
    for (const fault of ['capture-0', 'capture-1', 'outbox']) {
      const r = reset(); crash(r, 'freeze', fault);
      assert.equal(counts(), '1|0');
      assert.equal(ok(r, 'freeze').kind, fault === 'outbox' ? 'pending-outcome' : 'frozen');
      assert.equal(ok(r, 'recover').kind, 'accepted'); accepted(r);
      pass(`${fault}: interrupted local capture never admits partial work; retry freezes or recovers one request`);
    }
    for (const fault of ['hub-bytes-0', 'hub-bytes-1', 'hub-commit', 'hub-staged', 'hub-displaced', 'hub-published',
                         'response', 'outcome-recorded', 'baseline-recorded', 'settled']) {
      const r = reset(); const f = frozen(r); crash(r, 'recover', fault);
      if (fault.startsWith('hub-bytes')) assert.equal(counts(), '1|0');
      else { assert.equal(receipt(f.request).kind, 'accepted'); assert.equal(counts(), '2|1'); }
      fs.writeFileSync(at(r, 'atlas/newA.md'), 'newer working save');
      assert.equal(ok(r, 'freeze').kind, 'pending-outcome');
      assert.deepEqual(load(r, 'outbox.json'), f);
      assert.equal(ok(r, 'recover').kind, 'accepted'); accepted(r);
      assert.equal(read(r, 'atlas/newA.md'), 'newer working save');
      assert.equal(load(r, 'baseline.json').tree['scan-new-newA.md'].hash, hash('candidate-a'));
      pass(`${fault}: fresh-process replay settles original bytes/baseline once and leaves newer working files untouched`);
    }
    for (const entry of ['a', 'b']) {
      const r = reset(); const f = frozen(r); remote(entry, 'remote edit');
      const prior = capture();
      assert.equal(ok(r, 'recover').reason, 'changed-subtree');
      assert.deepEqual(capture(), prior);
      assert(!capture().tree['scan-new-newA.md']);
      assert.equal(load(r, 'baseline.json').generation, 10);
      for (const op of f.request.operations.filter((o) => o.hash)) assert(fs.existsSync(at(hub, `objects/${op.hash}`)));
      assert.equal(receipt(f.request).kind, 'conflict');
      pass(`competing edit of ${entry}: no removal or creation commits; all candidate bytes and original intent survive`);
    }
    {
      const r = reset(); const f = frozen(r);
      submit({ id: 'occupy', op: 'create', entry: 'occupier', parent: 'root', name: 'newB.md',
        hash: store(hub, 'occupied'), to: location(capture().tree, 'root') }); repair(hub);
      const prior = capture();
      assert.equal(ok(r, 'recover').reason, 'occupied-destination');
      assert.deepEqual(capture(), prior); assert(!capture().tree['scan-new-newA.md']);
      assert.equal(read(hub, 'atlas/newB.md'), 'occupied');
      assert.equal(receipt(f.request).kind, 'conflict');
      pass('last destination collision rejects the entire batch, including earlier planned deletions/creation');
    }
    for (const entry of ['a', 'other']) {
      const r = reset(); const f = frozen(r);
      for (const op of f.request.operations.filter((o) => o.hash)) store(hub, fs.readFileSync(at(r, `objects/${op.hash}`)));
      const outcome = admit(f.request, '', () => remote(entry, 'interleaved'));
      assert.equal(outcome.kind, entry === 'a' ? 'conflict' : 'accepted');
      assert.equal(ok(r, 'recover').kind, outcome.kind);
      assert.equal(capture().tree.other.hash, hash(entry === 'other' ? 'interleaved' : 'outside'));
      assert.equal(load(r, 'baseline.json').generation, entry === 'a' ? 10 : 12);
      assert.equal(load(r, 'baseline.json').tree.other.hash, hash('outside'), 'accepted position is not coverage of unrelated remote edits');
      pass(`CAS retry after ${entry} edit retains original conditions and does not adopt unrelated state into the local baseline`);
    }
    for (const fault of ['capacity', 'corrupt-transfer', 'second-capacity', 'rollback']) {
      const r = reset(); frozen(r); const before = capture();
      fail(r, 'recover', fault, fault === 'rollback' ? /division by zero/ : fault === 'corrupt-transfer' ? /hash mismatch/ : /ENOSPC/);
      assert.deepEqual(capture(), before); assert.equal(counts(), '1|0');
      assert.equal(read(hub, 'atlas/oldA.md'), 'same');
      assert.equal(ok(r, 'recover').kind, 'accepted'); accepted(r);
      pass(`${fault}: precommit failure has no receipt or partial revision; exact retry succeeds`);
    }
    {
      const r = reset(); const f = frozen(r);
      fail(r, 'recover', 'tree-capacity', /ENOSPC after metadata commit/);
      assert.equal(receipt(f.request).kind, 'accepted'); assert.equal(counts(), '2|1');
      assert.equal(ok(r, 'recover').kind, 'accepted'); accepted(r);
      pass('postcommit publication failure remains accepted-but-unavailable, never reported as rejected');
    }
    for (const fault of ['incomplete-scan', 'changed-scan']) {
      const r = reset();
      fail(r, 'freeze', fault, fault === 'incomplete-scan' ? /incomplete scan/ : /scan changed/);
      assert(!fs.existsSync(at(r, 'outbox.json'))); assert.equal(counts(), '1|0');
      pass(`${fault}: no frozen deletion proposal from an incomplete or detectably changing scan`);
    }
    for (const problem of ['missing-baseline', 'root-replaced', 'root-missing', 'exclusion', 'symlink', 'configuration']) {
      const r = reset();
      if (problem === 'missing-baseline') fs.unlinkSync(at(r, 'baseline.json'));
      if (problem === 'root-replaced' || problem === 'root-missing') fs.renameSync(at(r, 'atlas'), at(r, 'displaced'));
      if (problem === 'root-replaced') fs.mkdirSync(at(r, 'atlas'));
      if (problem === 'exclusion') fs.mkdirSync(at(r, 'atlas/.git'));
      if (problem === 'symlink') fs.symlinkSync(at(r, 'atlas/newA.md'), at(r, 'atlas/link.md'));
      if (problem === 'configuration') save(r, 'config.json', { threshold: 20 });
      fail(r, 'freeze', '', /ENOENT|root identity|excluded content|ELOOP|configuration changed/);
      assert(!fs.existsSync(at(r, 'outbox.json'))); assert.equal(counts(), '1|0');
      pass(`${problem}: enrollment/health/exclusion uncertainty cannot infer remote deletion`);
    }
    {
      const r = reset(1);
      const review = ok(r, 'freeze'); assert.equal(review.kind, 'bulk-review');
      assert(!fs.existsSync(at(r, 'outbox.json')));
      fs.appendFileSync(at(r, 'atlas/newA.md'), 'later');
      const updated = ok(r, 'freeze', '', review.fingerprint);
      assert.equal(updated.kind, 'bulk-review'); assert.notEqual(updated.fingerprint, review.fingerprint);
      assert.equal(ok(r, 'freeze', '', updated.fingerprint).kind, 'frozen');
      assert.equal(load(r, 'outbox.json').request.operations.filter((o) => o.op === 'delete').length, 2);
      assert.equal(ok(r, 'recover').kind, 'accepted');
      pass('whole-scan deletion threshold requires exact-plan approval; changed candidates invalidate approval before freezing');
    }
    for (const problem of ['root-replaced', 'exclusion', 'configuration']) {
      const r = reset(); const f = frozen(r);
      if (problem === 'root-replaced') { fs.renameSync(at(r, 'atlas'), at(r, 'displaced')); fs.mkdirSync(at(r, 'atlas')); }
      if (problem === 'exclusion') fs.mkdirSync(at(r, 'atlas/.git'));
      if (problem === 'configuration') save(r, 'config.json', { threshold: 20 });
      fail(r, 'recover', '', /root identity|excluded content|configuration changed/);
      assert.equal(receipt(f.request), undefined); assert.equal(counts(), '1|0');
      assert.deepEqual(load(r, 'outbox.json'), f);
      assert.equal(read(r, `objects/${hash('candidate-a')}`), 'candidate-a');
      pass(`${problem} after capture: frozen work survives, but fresh hub admission stops`);
    }
    for (const committed of [false, true]) {
      const r = reset(); const f = frozen(r);
      if (committed) crash(r, 'recover', 'hub-commit');
      fs.unlinkSync(at(r, 'baseline.json'));
      fail(r, 'recover', '', /ENOENT/);
      assert(!fs.existsSync(at(r, 'baseline.json')));
      assert.equal(receipt(f.request)?.kind, committed ? 'accepted' : undefined);
      if (committed) assert.equal(load(r, 'outcome.json').kind, 'accepted');
      assert.equal(read(r, 'atlas/newA.md'), 'candidate-a');
      pass(`baseline lost ${committed ? 'after' : 'before'} commit: recover known outcome only, never reconstruct state or admit fresh deletion`);
    }
    {
      const r = reset(); frozen(r); crash(r, 'recover', 'hub-commit');
      remote('other', 'new hub head');
      fs.unlinkSync(at(hub, `objects/${hash('same')}`));
      assert.equal(ok(r, 'recover').generation, 11);
      assert.equal(capture().generation, 12); assert.equal(counts(), '3|2');
      assert.equal(load(r, 'baseline.json').generation, 11);
      const f = load(r, 'outbox.json'); f.request.operations[2].name = 'changed.md'; save(r, 'outbox.json', f);
      fail(r, 'recover', '', /operation identity reused/); assert.equal(counts(), '3|2');
      pass('old-history expiry/new head cannot alter receipt generation; changed-input reuse is rejected');
    }
    {
      const r = reset(); frozen(r);
      fs.writeFileSync(at(r, `objects/${hash('candidate-a')}`), 'damaged');
      fail(r, 'recover', '', /frozen candidate hash mismatch/); assert.equal(counts(), '1|0');
      fs.writeFileSync(at(r, `objects/${hash('candidate-a')}`), 'candidate-a'); flush(at(r, `objects/${hash('candidate-a')}`));
      crash(r, 'recover', 'hub-commit');
      fs.writeFileSync(at(hub, `objects/${hash('candidate-a')}`), 'damaged');
      fail(r, 'recover', '', /accepted content hash mismatch/); assert.equal(counts(), '2|1');
      fs.writeFileSync(at(hub, `objects/${hash('candidate-a')}`), 'candidate-a'); flush(at(hub, `objects/${hash('candidate-a')}`));
      assert.equal(ok(r, 'recover').kind, 'accepted'); accepted(r);
      pass('corrupt frozen/committed objects stop submission/recovery rather than inventing a successful result');
    }
    console.log(`PASS ${groups} bounded scan-fallback groups; no general scanner, replica pull installer, GC or power-loss certification`);
  } finally {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    for (const replica of replicas) fs.rmSync(replica, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}
