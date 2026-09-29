// THROWAWAY: real replica scans -> durable multi-request outbox, coordinated with the incoming subtree journal.
// Tiny ASCII fixtures, one serialized worker at a time; not a daemon, scheduler or production batch schema.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { container, containerCli, sql, literal, hash, store, flush } from './hub-commit.mjs';
import { capture, location, subtree, decide, submit } from './directory-safety.mjs';
import { repair } from './subtree-lifecycle.mjs';
import { save, load, receipt } from './scan-fallback.mjs';
import { python, send, collect, guard } from './incoming-journal.mjs';

const script = fileURLToPath(import.meta.url);
const at = path.join;
const pick = (tree, ids) => Object.fromEntries(ids.map((id) => [id, tree[id] ?? null]));
const where = (tree, id) => location(tree, id).map((part) => part[2]).reverse().filter(Boolean).join('/');
const owner = (rel) => rel.split('/')[0].toLowerCase();
const parentOf = (rel) => rel.split('/').slice(0, -1).join('/');
const byDepth = (a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1);
function boundary(point, fault) {
  if (point === fault) process.kill(process.pid, 'SIGKILL');
}
function child(result) {
  if (result.signal === 'SIGKILL') process.kill(process.pid, 'SIGKILL');
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
function boxes(state) {
  return fs.readdirSync(at(state, 'outbox')).filter((n) => n.endsWith('.json')).sort().map((n) => load(at(state, 'outbox'), n));
}
function derive(tree, scan, key) {
  // One owner's stable observation vs its baseline: conditional edits/removals/creations, never a guessed rename.
  // Filesystem names such as __proto__ or constructor are ordinary keys here, so every name-indexed table is a Map.
  const known = new Map(Object.keys(tree).filter((id) => id !== 'root' && !tree[id].deleted)
    .map((id) => [where(tree, id), id]).filter(([rel]) => owner(rel) === key));
  const kept = (rel) => rel === '' || (known.has(rel) && scan.get(rel)?.[0] === tree[known.get(rel)].kind);
  const operations = [], structure = [], created = new Map();
  let next = tree, removed = 0;
  const add = (operation, signature) => {
    const decision = decide(next, operation);
    if (decision.reason) throw Object.assign(new Error(decision.reason), { review: decision.reason });
    next = decision.tree;
    operations.push(operation);
    if (signature) structure.push(signature);
  };
  try {
    for (const rel of [...known.keys()].sort(byDepth)) {
      const id = known.get(rel);
      if (!kept(rel) && kept(parentOf(rel))) {
        // A missing folder is one operation but counts every reviewed descendant toward the bulk guard.
        const expected = subtree(tree, id);
        removed += expected.entries.length;
        add({ op: 'delete', entry: id, expected }, `delete:${id}`);
      } else if (kept(rel) && tree[id].kind === 'file' && scan.get(rel)[1] !== tree[id].hash) {
        add({ op: 'edit', entry: id, expected: tree[id].content, hash: scan.get(rel)[1] });
      }
    }
    for (const rel of [...scan.keys()].filter((r) => !kept(r)).sort(byDepth)) {
      const up = parentOf(rel), parent = up === '' ? 'root' : kept(up) ? known.get(up) : created.get(up);
      const [kind, digest] = scan.get(rel);
      created.set(rel, randomUUID());
      add({ op: 'create', entry: created.get(rel), parent, name: rel.split('/').at(-1),
        ...(kind === 'dir' ? { kind, hash: null } : { hash: digest }), to: location(next, parent) }, `create:${rel}:${kind}`);
    }
  } catch (error) {
    if (!error.review) throw error;
    return { reason: error.review };
  }
  // Stable observation identity: the differing paths' baseline context plus their observed kinds/digests, not fresh
  // entry UUIDs. Paths matching the baseline are omitted, so a stationary-file delivery to a sibling in the same owner
  // does not make unchanged conflicted work look new.
  const byPath = (a, b) => (a[0] < b[0] ? -1 : 1);
  const differs = (rel) => !kept(rel) || (tree[known.get(rel)].kind === 'file' && scan.get(rel)[1] !== tree[known.get(rel)].hash);
  const signature = hash(JSON.stringify([[...known].filter(([rel]) => differs(rel)).sort(byPath).map(([rel, id]) => {
    const e = tree[id];
    return [rel, id, e.parent, e.name, e.kind, e.content, e.place, e.hash];
  }), [...scan].filter(([rel]) => !known.has(rel) || differs(rel)).sort(byPath)]));
  return { operations, structure, removed, signature };
}
function freeze(replica, approval = '', fault = '') {
  const state = at(replica, 'state');
  const observed = child(python('observe', replica, null, fault));
  if (observed['*']) return observed; // Root, configuration, baseline or top-level listing health stops every owner.
  const baseline = load(state, 'baseline.json'), tree = baseline.tree;
  guard(replica, baseline);
  const { threshold } = JSON.parse(fs.readFileSync(at(state, 'config.json'), 'utf8'));
  // Unknown or accepted-but-unsettled outcomes make an owner wait; only a recorded conflict admits later candidates.
  const waiting = new Map(), conflicted = new Map();
  for (const box of boxes(state)) {
    const name = `${box.request.id}.json`;
    const into = fs.existsSync(at(state, 'outcomes', name)) && load(at(state, 'outcomes'), name).kind === 'conflict' ? conflicted : waiting;
    for (const key of box.owners) into.set(key, [...(into.get(key) ?? []), box]);
  }
  const stopped = new Map(), healthy = new Map(), parts = new Map(), links = [];
  for (const [key, seen] of Object.entries(observed.owners)) {
    const derived = seen.stop ? { reason: seen.stop } : derive(tree, new Map(Object.entries(seen.scan)), key);
    if (derived.reason) { stopped.set(key, derived.reason); continue; }
    healthy.set(key, derived);
    if (waiting.has(key)) {
      // No overlapping replacement before recovery. Structural drift here may pair with a free owner's removal.
      const frozen = new Set(waiting.get(key).flatMap((b) => b.structure));
      if (!derived.structure.every((s) => frozen.has(s))) stopped.set(key, 'unfrozen-structure');
    } else if (!conflicted.has(key) && derived.operations.length) parts.set(key, derived);
  }
  for (const [key, records] of conflicted) {
    // A changed observation of a known-conflict owner becomes one separate later candidate covering every owner of its
    // conflicted requests (never half a move), derived against the same unsettled baseline. Seen observations are skipped.
    const derived = healthy.get(key);
    if (!derived || waiting.has(key) || records.some((b) => (b.seen ?? []).some(([k, s]) => k === key && s === derived.signature))) continue;
    const group = new Set([key]);
    for (const k of group) for (const b of conflicted.get(k) ?? []) for (const o of b.owners) group.add(o);
    if ([...group].some((k) => !healthy.has(k) || waiting.has(k))) { stopped.set(key, 'component-review'); continue; }
    for (const k of group) parts.set(k, healthy.get(k));
    links.push([...group]);
  }
  // ponytail: every structural owner joins one conservative batch because create/remove pairing is unknown;
  // finer coupling needs established identity evidence.
  const structural = [...parts.keys()].filter((k) => parts.get(k).structure.length);
  const parent = new Map([...parts.keys()].map((k) => [k, k]));
  const find = (k) => (parent.get(k) === k ? k : find(parent.get(k)));
  for (const set of [...links, structural]) for (const k of set) parent.set(find(k), find(set[0]));
  const components = new Map();
  for (const k of parts.keys()) components.set(find(k), [...(components.get(find(k)) ?? []), k]);
  const result = { frozen: [] };
  for (const owners of components.values()) {
    const operations = owners.flatMap((k) => parts.get(k).operations);
    if (!operations.length) continue;
    if (owners.some((k) => parts.get(k).structure.length)) {
      const removed = owners.reduce((n, k) => n + parts.get(k).removed, 0);
      const fingerprint = hash(JSON.stringify(operations.filter((o) => o.op === 'delete').map((o) => [o.entry, o.expected])));
      if (stopped.size) { result.structural = 'incomplete-coverage'; continue; }
      if (removed > threshold && approval !== fingerprint) { Object.assign(result, { structural: 'bulk-review', fingerprint }); continue; }
    }
    let next = tree;
    for (const operation of operations) next = decide(next, operation).tree;
    const touched = Object.keys(next).filter((id) => !same(next[id], tree[id]));
    for (const op of operations.filter((o) => o.hash)) {
      assert.equal(hash(fs.readFileSync(at(state, 'objects', op.hash))), op.hash, 'candidate bytes not flushed');
    }
    const request = { id: randomUUID(), operations };
    save(at(state, 'outbox'), `${request.id}.json`, { request, owners, before: pick(tree, touched), after: pick(next, touched),
      structure: owners.flatMap((k) => parts.get(k).structure), seen: owners.map((k) => [k, parts.get(k).signature]) });
    boundary('published-one', fault);
    result.frozen.push(request.id);
  }
  return { ...result, stopped: Object.fromEntries(stopped) };
}

export { freeze };

const main = process.argv[1] && path.resolve(process.argv[1]) === script;
if (main && process.argv[2] === '--worker') {
  const [action, replica, hub, fault = '', approval = ''] = process.argv.slice(3);
  assert(path.basename(replica).startsWith('os-sync-PROTOTYPE-incoming-scan-'));
  assert(['freeze', 'send', 'pull', 'collect'].includes(action));
  let output;
  if (action === 'freeze') output = freeze(replica, approval, fault);
  else if (action === 'send') output = send(replica, hub, fault);
  else if (action === 'collect') output = collect(replica, hub, fault);
  else { repair(hub); output = child(python('pull', replica, { tree: capture().tree, objects: at(hub, 'objects') }, fault)); }
  console.log(JSON.stringify(output));
} else if (main) {
  assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway', 'refuse a container without the scratch label');
  const root = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-scan-harness-')), hub = at(root, 'hub');
  const replicas = [];
  let ownsSchema = false, groups = 0;
  const pass = (message) => { groups++; console.log(`PASS ${message}`); };
  const counts = () => sql('SELECT (SELECT count(*) FROM directory_revisions), (SELECT count(*) FROM receipts);');
  const state = (r) => at(r, 'state');
  const read = (r, rel) => fs.readFileSync(at(r, rel), 'utf8');
  const write = (r, rel, body) => fs.writeFileSync(at(r, 'atlas', rel), body);
  const exists = (...parts) => fs.existsSync(at(...parts));
  const baseline = (r) => load(state(r), 'baseline.json').tree;
  const queued = (r) => boxes(state(r));
  const outbox = (r, id) => (exists(state(r), 'outbox', `${id}.json`) ? load(at(state(r), 'outbox'), `${id}.json`) : undefined);
  const owners = (r) => queued(r).map((b) => b.owners.join(',')).sort();
  const records = (r, folder) => fs.readdirSync(at(state(r), folder)).filter((n) => n.endsWith('.json')).sort()
    .map((n) => load(at(state(r), folder), n));
  const journals = (r) => fs.readdirSync(at(state(r), 'ops')).filter((n) => exists(state(r), 'ops', n, 'journal.json'))
    .map((n) => load(at(state(r), 'ops', n), 'journal.json'));
  const worker = (action, r, fault = '', approval = '') => spawnSync(process.execPath,
    [script, '--worker', action, r, hub, fault, approval], { encoding: 'utf8', timeout: 120000 });
  const ok = (action, r, fault = '', approval = '') => {
    const c = worker(action, r, fault, approval); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout);
  };
  const killed = (action, r, fault) => { const c = worker(action, r, fault); assert.equal(c.signal, 'SIGKILL', c.stderr + c.stdout); };
  const tick = (r) => ({ freeze: ok('freeze', r), send: ok('send', r), pull: ok('pull', r) });
  const idle = { frozen: [], stopped: {} };
  function listing(dir, prefix = '') {
    const out = Object.create(null); // Names like __proto__ must stay own keys.
    for (const name of fs.readdirSync(dir).sort()) {
      const full = at(dir, name);
      if (fs.lstatSync(full).isDirectory()) { out[prefix + name] = 'dir'; Object.assign(out, listing(full, `${prefix}${name}/`)); }
      else out[prefix + name] = fs.readFileSync(full).toString('base64');
    }
    return out;
  }
  function converged(r) {
    assert.deepEqual(listing(at(r, 'atlas')), listing(at(hub, 'atlas')));
    assert.deepEqual(baseline(r), capture().tree);
  }
  const edit = (entry, body) => ({ id: randomUUID(), op: 'edit', entry, expected: capture().tree[entry].content, hash: store(hub, body) });
  const move = (entry, parent, name) => {
    const tree = capture().tree;
    return { id: randomUUID(), op: 'move', entry, parent, name, from: location(tree, entry), to: location(tree, parent) };
  };
  const create = (entry, parent, name, body) => ({ id: randomUUID(), op: 'create', entry, parent, name,
    ...(body === undefined ? { kind: 'dir', hash: null } : { hash: store(hub, body) }), to: location(capture().tree, parent) });
  function remote(...requests) {
    for (const make of requests) assert.equal(submit(make()).kind, 'accepted');
    repair(hub);
  }
  function reset(threshold = 10) {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    sql(fs.readFileSync(new URL('./directory-state.sql', import.meta.url), 'utf8'));
    ownsSchema = true;
    fs.rmSync(hub, { recursive: true, force: true });
    fs.mkdirSync(at(hub, 'objects'), { recursive: true }); flush(hub); flush(root);
    const entry = (parent, name, kind, body) => ({ parent, name, kind, content: 0, place: 0,
      hash: body === undefined ? null : store(hub, body), deleted: false });
    const tree = { root: entry(null, '', 'dir'), alpha: entry('root', 'Alpha', 'dir'), a: entry('alpha', 'a.md', 'file', 'alpha-a'),
      sub: entry('alpha', 'Sub', 'dir'), deep: entry('sub', 'deep.md', 'file', 'deep'), beta: entry('root', 'Beta', 'dir'),
      b: entry('beta', 'b.md', 'file', 'beta-b'), gamma: entry('root', 'Gamma', 'dir'), g: entry('gamma', 'g.md', 'file', 'gamma'),
      project: entry('root', 'Project', 'dir'), note: entry('project', 'note.md', 'file', 'note'),
      empty: entry('project', 'Empty', 'dir'), top: entry('root', 'top.md', 'file', 'top'),
      bin: entry('root', 'bin.dat', 'file', Buffer.from([0, 255, 1])) };
    sql(`UPDATE directory_state SET generation = 10, tree = ${literal(tree)};
      INSERT INTO directory_revisions SELECT generation, tree FROM directory_state;`);
    repair(hub);
    const r = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-scan-'));
    replicas.push(r);
    fs.cpSync(at(hub, 'atlas'), at(r, 'atlas'), { recursive: true });
    for (const folder of ['ops', 'objects', 'captures', 'held-requests', 'held-outcomes', 'outbox', 'outcomes', 'sent']) {
      fs.mkdirSync(at(state(r), folder), { recursive: true });
    }
    const config = JSON.stringify({ threshold });
    fs.writeFileSync(at(state(r), 'config.json'), config); flush(at(state(r), 'config.json'));
    const s = fs.statSync(at(r, 'atlas'), { bigint: true }), rootIdentity = [Number(s.dev), Number(s.ino)];
    assert(rootIdentity.every(Number.isSafeInteger));
    save(state(r), 'baseline.json', { root: rootIdentity, policy: hash(config), tree });
    return r;
  }
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(), containerCli,
      python: spawnSync('python3', ['--version'], { encoding: 'utf8' }).stdout.trim(),
      postgres: sql('SELECT version();'), fsync: sql('SHOW fsync;'), synchronous_commit: sql('SHOW synchronous_commit;') }));
    {
      const r = reset();
      write(r, 'Alpha/a.md', 'local-a');
      write(r, 'Gamma/g.tmp', 'local-g'); fs.renameSync(at(r, 'atlas/Gamma/g.tmp'), at(r, 'atlas/Gamma/g.md'));
      assert.equal(ok('freeze', r).frozen.length, 2);
      assert.deepEqual(owners(r), ['alpha', 'gamma']);
      assert.deepEqual(queued(r).map((b) => b.request.operations.map((o) => [o.op, o.entry, o.expected])).sort(),
        [[['edit', 'a', 0]], [['edit', 'g', 0]]]);
      assert.deepEqual(Object.values(ok('send', r)), ['accepted', 'accepted']);
      assert.deepEqual([capture().tree.a.hash, capture().tree.g.hash], [hash('local-a'), hash('local-g')]);
      assert.equal(queued(r).length, 0);
      assert.equal(records(r, 'sent').length, 2);
      const before = counts();
      assert.deepEqual(tick(r), { freeze: idle, send: {}, pull: {} });
      assert.equal(counts(), before);
      converged(r);
      write(r, 'Alpha/a.md', 'local-a2');
      ok('freeze', r);
      assert.deepEqual(queued(r)[0].request.operations.map((o) => o.expected), [1]);
      assert.deepEqual(Object.values(ok('send', r)), ['accepted']);
      converged(r);
      pass('in-place and atomic saves between ticks: one request per owner, then unchanged ticks add no request or revision');
    }
    for (const fault of ['hub-commit', 'outcome-recorded', 'settled', 'archived']) {
      const r = reset();
      write(r, 'Alpha/a.md', 'first');
      const [id] = ok('freeze', r).frozen, [box] = queued(r);
      killed('send', r, fault);
      assert.equal(receipt(box.request).kind, 'accepted');
      write(r, 'Alpha/a.md', 'newer');
      assert.deepEqual(ok('freeze', r), idle);
      assert.deepEqual(queued(r), [box]);
      const prior = counts();
      assert.deepEqual(ok('send', r), { [id]: 'accepted' });
      assert.equal(counts(), prior, 'recovery by the same identity adds no second mutation');
      assert.deepEqual(records(r, 'sent'), [{ box, outcome: receipt(box.request) }]);
      assert.equal(queued(r).length, 0);
      assert.equal(baseline(r).a.hash, hash('first'));
      assert.equal(read(r, 'atlas/Alpha/a.md'), 'newer', 'settling the older proposal leaves the newer save');
      assert.equal(read(r, `state/objects/${hash('first')}`), 'first');
      const [next] = ok('freeze', r).frozen;
      assert.notEqual(next, id);
      assert.deepEqual(queued(r)[0].request.operations, [{ op: 'edit', entry: 'a', expected: 1, hash: hash('newer') }]);
      assert.deepEqual(ok('send', r), { [next]: 'accepted' });
      converged(r);
      pass(`${fault}: uncertain outgoing outcome recovers by the same identity; a newer save waits and then gets a fresh request`);
    }
    for (const fault of ['captured-one', 'published-one']) {
      const r = reset();
      write(r, 'Alpha/a.md', 'local-a'); write(r, 'Gamma/g.md', 'local-g');
      killed('freeze', r, fault);
      const survivors = queued(r);
      assert.equal(survivors.length, fault === 'captured-one' ? 0 : 1);
      assert.equal(ok('freeze', r).frozen.length, 2 - survivors.length);
      assert.deepEqual(owners(r), ['alpha', 'gamma']);
      for (const box of survivors) assert(queued(r).some((b) => same(b, box)));
      assert.deepEqual(Object.values(ok('send', r)), ['accepted', 'accepted']);
      assert.equal(counts(), '3|2');
      converged(r);
      pass(`${fault}: interrupted capture/publication leaves no partial request; restart freezes each owner exactly once`);
    }
    {
      const r = reset();
      write(r, 'Alpha/a.md', 'local-a');
      remote(() => edit('a', 'remote-a'));
      const [id] = ok('freeze', r).frozen, [box] = queued(r);
      assert.deepEqual(ok('send', r), { [id]: 'conflict-review' });
      write(r, 'Alpha/a.md', 'newer-local'); write(r, 'Gamma/g.md', 'local-g');
      remote(() => edit('b', 'remote-b'), () => edit('deep', 'remote-deep'));
      const first = tick(r), later = first.freeze.frozen.find((f) => outbox(r, f)?.owners[0] === 'alpha');
      assert.equal(first.freeze.frozen.length, 2, 'later alpha candidate plus disjoint gamma edit');
      assert.deepEqual(first.send, { [id]: 'conflict-review', [later]: 'conflict-review',
        [first.freeze.frozen.find((f) => f !== later)]: 'accepted' });
      assert.deepEqual(first.pull, { 'Alpha/a.md': 'fenced', 'Alpha/Sub/deep.md': 'completed', 'Beta/b.md': 'completed' });
      const prior = counts();
      assert.deepEqual(tick(r), { freeze: idle, send: { [id]: 'conflict-review', [later]: 'conflict-review' }, pull: { 'Alpha/a.md': 'fenced' } });
      assert.equal(counts(), prior, 'an unchanged later observation is deduplicated, not resubmitted every tick');
      assert(queued(r).some((b) => same(b, box)), 'the original conflicted request is unchanged');
      assert.equal(read(r, `state/objects/${hash('local-a')}`), 'local-a');
      assert.equal(read(r, `state/objects/${hash('newer-local')}`), 'newer-local');
      assert.equal(read(r, 'atlas/Alpha/a.md'), 'newer-local');
      assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'remote-deep', 'an independent file in the conflicted owner installs');
      assert.equal(read(r, 'atlas/Beta/b.md'), 'remote-b');
      assert.equal(capture().tree.g.hash, hash('local-g'));
      assert.equal(capture().tree.a.hash, hash('remote-a'));
      pass('known conflict stays intact; a later save is retained once as a separate candidate while a same-owner sibling and disjoint owners progress');
    }
    {
      const r = reset();
      write(r, 'Alpha/a.md', 'A');
      remote(() => edit('a', 'remote-a'));
      const [id] = ok('freeze', r).frozen, [box] = queued(r);
      assert.deepEqual(ok('send', r), { [id]: 'conflict-review' });
      const ids = [id];
      for (const body of ['B', 'B', 'C', 'C', 'B']) {
        write(r, 'Alpha/a.md', body);
        const before = counts(), out = tick(r);
        ids.push(...out.freeze.frozen);
        assert.deepEqual(Object.values(out.send), ids.map(() => 'conflict-review'));
        if (!out.freeze.frozen.length) assert.equal(counts(), before, `unchanged ${body} observation adds no receipt`);
      }
      assert.equal(ids.length, 3, 'B and C each retained once; repeated or returning observations are deduplicated');
      assert(queued(r).some((b) => same(b, box)));
      assert.deepEqual(ids.map((i) => outbox(r, i).request.operations), ['A', 'B', 'C'].map((body) =>
        [{ op: 'edit', entry: 'a', expected: 0, hash: hash(body) }]), 'every candidate keeps the original precondition');
      assert.deepEqual(ids.map((i) => receipt(outbox(r, i).request).reason), ['stale-content', 'stale-content', 'stale-content']);
      for (const body of ['A', 'B', 'C']) assert.equal(read(r, `state/objects/${hash(body)}`), body);
      assert.equal(capture().tree.a.hash, hash('remote-a'));
      assert.equal(read(r, 'atlas/Alpha/a.md'), 'B');
      pass('repeated B/C saves after a known conflict: each distinct stable observation is one immutable candidate; repeats add nothing');
    }
    {
      const r = reset();
      write(r, 'Alpha/a.md', 'first');
      const [id] = ok('freeze', r).frozen;
      killed('send', r, 'hub-commit');
      write(r, 'Alpha/new.md', 'new'); write(r, 'Project/p.md', 'p');
      assert.deepEqual(ok('freeze', r), { frozen: [], stopped: { alpha: 'unfrozen-structure' }, structural: 'incomplete-coverage' });
      assert.deepEqual(ok('send', r), { [id]: 'accepted' });
      assert.equal(ok('freeze', r).frozen.length, 1);
      assert.deepEqual(owners(r), ['alpha,project']);
      assert.deepEqual(Object.values(ok('send', r)), ['accepted']);
      converged(r);
      pass('structural drift on an uncertain-outcome owner waits and blocks other structure until the same request recovers');
    }
    {
      const r = reset();
      write(r, 'Project/new.md', 'new');
      fs.mkdirSync(at(r, 'atlas/Notes/Deep'), { recursive: true }); write(r, 'Notes/Deep/n.md', 'n');
      fs.unlinkSync(at(r, 'atlas/top.md'));
      fs.renameSync(at(r, 'atlas/Gamma/g.md'), at(r, 'atlas/Beta/g.md'));
      fs.renameSync(at(r, 'atlas/Beta/b.md'), at(r, 'atlas/Beta/B.md'));
      fs.rmdirSync(at(r, 'atlas/Project/Empty'));
      assert.equal(ok('freeze', r).frozen.length, 1);
      const [box] = queued(r), ops = box.request.operations;
      assert.deepEqual(box.owners.sort(), ['beta', 'gamma', 'notes', 'project', 'top.md']);
      assert.deepEqual(ops.filter((o) => o.op === 'delete').map((o) => o.entry).sort(), ['b', 'empty', 'g', 'top']);
      assert.deepEqual(ops.filter((o) => o.op === 'create').map((o) => o.name).sort(), ['B.md', 'Deep', 'Notes', 'g.md', 'n.md', 'new.md']);
      assert(ops.every((o) => ['create', 'delete'].includes(o.op)), 'no move or rename identity is guessed');
      assert.deepEqual(ok('send', r), { [box.request.id]: 'accepted' });
      const t = capture().tree;
      assert(['b', 'empty', 'g', 'top'].every((id) => t[id].deleted));
      const [freshId, fresh] = Object.entries(t).find(([, e]) => !e.deleted && e.name === 'g.md');
      assert.notEqual(freshId, 'g');
      assert.deepEqual([fresh.parent, fresh.content, fresh.hash], ['beta', 0, hash('gamma')]);
      converged(r);
      assert.deepEqual(ok('freeze', r), idle);
      pass('real scan: create, removal, empty-folder removal, cross-owner external move and case-only rename form one coupled batch with fresh identities');
    }
    {
      const r = reset();
      fs.renameSync(at(r, 'atlas/Gamma/g.md'), at(r, 'atlas/Beta/g.md'));
      remote(() => edit('g', 'remote-g'));
      const [id] = ok('freeze', r).frozen, [box] = queued(r);
      assert.deepEqual(ok('send', r), { [id]: 'conflict-review' });
      assert.equal(load(at(state(r), 'outcomes'), `${id}.json`).reason, 'changed-subtree');
      remote(() => edit('note', 'remote-note'), () => edit('b', 'remote-b'));
      write(r, 'Alpha/a.md', 'local-a'); write(r, 'Project/extra.md', 'extra');
      const first = tick(r);
      assert.equal(first.freeze.frozen.length, 2, 'queued structure already frozen does not block a disjoint creation');
      assert.deepEqual(Object.values(first.send).sort(), ['accepted', 'accepted', 'conflict-review']);
      assert.deepEqual(first.pull, { beta: 'fenced', gamma: 'fenced', 'Project/note.md': 'completed' });
      assert.equal(read(r, 'atlas/Project/note.md'), 'remote-note');
      const prior = counts();
      assert.deepEqual(tick(r).freeze, idle, 'unchanged conflicted structure with fresh UUIDs is not re-frozen');
      assert.equal(counts(), prior);
      write(r, 'Beta/g.md', 'moved-edit');
      const [moved] = ok('freeze', r).frozen, later = outbox(r, moved);
      assert.deepEqual([...later.owners].sort(), ['beta', 'gamma'], 'a changed side keeps the unchanged removal side');
      assert.deepEqual(later.request.operations.map((o) => [o.op, o.op === 'delete' ? o.entry : o.name, o.hash ?? null]).sort(),
        [['create', 'g.md', hash('moved-edit')], ['delete', 'g', null]]);
      assert.deepEqual(ok('send', r)[moved], 'conflict-review');
      write(r, 'Gamma/late.md', 'late'); write(r, 'Project/more.md', 'more');
      const [coupled] = ok('freeze', r).frozen;
      assert.deepEqual([...outbox(r, coupled).owners].sort(), ['beta', 'gamma', 'project']);
      assert.equal(ok('send', r)[coupled], 'conflict-review');
      assert(queued(r).some((b) => same(b, box)));
      assert.equal(read(r, 'atlas/Beta/g.md'), 'moved-edit');
      assert.equal(read(r, 'atlas/Gamma/late.md'), 'late');
      assert(!capture().tree.g.deleted, 'no half of the ambiguous move is admitted');
      assert(!Object.values(capture().tree).some((e) => ['g.md', 'more.md', 'late.md'].includes(e.name) && e.parent !== 'gamma'));
      pass('conflicted cross-owner move: unchanged work neither repeats nor blocks a disjoint creation; later candidates keep both sides');
    }
    {
      const r = reset(2);
      for (const rel of ['top.md', 'bin.dat', 'Gamma/g.md']) fs.unlinkSync(at(r, 'atlas', rel));
      write(r, 'Alpha/a.md', 'local-a');
      const review = ok('freeze', r);
      assert.equal(review.structural, 'bulk-review');
      assert.deepEqual(owners(r), ['alpha'], 'edits still progress while deletions await review');
      fs.unlinkSync(at(r, 'atlas/Project/note.md'));
      const changed = ok('freeze', r, '', review.fingerprint);
      assert.equal(changed.structural, 'bulk-review');
      assert.notEqual(changed.fingerprint, review.fingerprint, 'changed evidence voids the earlier approval');
      assert.deepEqual(owners(r), ['alpha']);
      assert.equal(ok('freeze', r, '', changed.fingerprint).frozen.length, 1);
      const structural = queued(r).find((b) => b.structure.length);
      assert.deepEqual(structural.owners.sort(), ['bin.dat', 'gamma', 'project', 'top.md']);
      assert.equal(structural.request.operations.filter((o) => o.op === 'delete').length, 4);
      assert.deepEqual(Object.values(ok('send', r)), ['accepted', 'accepted']);
      assert(['top', 'bin', 'g', 'note'].every((id) => capture().tree[id].deleted));
      converged(r);
      pass('aggregate deletion threshold counts four single-file owners before partition; changed evidence requires fresh approval');
    }
    {
      const r = reset(3);
      fs.rmSync(at(r, 'atlas/Alpha'), { recursive: true });
      const review = ok('freeze', r);
      assert.equal(review.structural, 'bulk-review', 'one recursive removal counts its four reviewed entries');
      assert.equal(queued(r).length, 0);
      assert.equal(ok('freeze', r, '', review.fingerprint).frozen.length, 1);
      assert.deepEqual(queued(r)[0].request.operations.map((o) => [o.op, o.entry, o.expected.entries.length]), [['delete', 'alpha', 4]]);
      assert.deepEqual(Object.values(ok('send', r)), ['accepted']);
      assert(['alpha', 'a', 'sub', 'deep'].every((id) => capture().tree[id].deleted));
      pass('recursive folder removal is guarded by its descendant count, then removes the reviewed subtree only after approval');
    }
    for (const fault of ['held-one', 'published-one', 'published']) {
      const r = reset();
      remote(() => move('sub', 'beta', 'Sub'));
      killed('pull', r, fault);
      write(r, 'Gamma/g.md', 'local-g');
      fs.unlinkSync(at(r, 'atlas/top.md'));
      const during = ok('freeze', r);
      assert.deepEqual(during.stopped, { alpha: 'journal-reserved', beta: 'journal-reserved' });
      assert.equal(during.structural, 'incomplete-coverage');
      assert.deepEqual(owners(r), ['gamma']);
      assert.deepEqual(Object.values(ok('send', r)), ['accepted']);
      assert(!capture().tree.alpha.deleted && !capture().tree.sub.deleted && !capture().tree.top.deleted, 'no false deletion');
      assert(records(r, 'sent').every((s) => s.box.request.operations.every((o) => o.op === 'edit')), 'no empty-directory upload');
      assert.deepEqual(ok('pull', r), { 'alpha,beta': 'completed' });
      write(r, 'Beta/Sub/deep.md', 'after-pull');
      assert.equal(ok('freeze', r).frozen.length, 2);
      assert.deepEqual(owners(r), ['beta', 'top.md']);
      assert.deepEqual(queued(r).find((b) => b.owners[0] === 'beta').request.operations, [{ op: 'edit', entry: 'deep', expected: 0, hash: hash('after-pull') }]);
      assert.deepEqual(Object.values(ok('send', r)), ['accepted', 'accepted']);
      converged(r);
      pass(`${fault}: unfinished incoming journal reserves source and destination; no false deletion/upload, a disjoint edit proceeds, capture resumes after completion`);
    }
    {
      const r = reset();
      // Explicit structural component: a stationary-only deep edit would not hold a.md at all.
      remote(() => edit('deep', 'deep-remote'), () => create('fresh', 'alpha', 'Fresh'));
      killed('pull', r, 'planned');
      write(r, 'Alpha/a.md', 'dirty');
      assert.deepEqual(ok('freeze', r), { frozen: [], stopped: { alpha: 'journal-reserved' } });
      assert.deepEqual(ok('pull', r), { alpha: 'changed-tree' });
      assert.equal(journals(r)[0].phase, 'cancelled', 'reservation released durably before any capture');
      assert.equal(ok('freeze', r).frozen.length, 1);
      assert.deepEqual(queued(r)[0].request.operations, [{ op: 'edit', entry: 'a', expected: 0, hash: hash('dirty') }]);
      assert.deepEqual(Object.values(ok('send', r)), ['accepted']);
      assert.deepEqual(ok('pull', r), { alpha: 'completed' });
      assert.deepEqual([read(r, 'atlas/Alpha/a.md'), read(r, 'atlas/Alpha/Sub/deep.md')], ['dirty', 'deep-remote']);
      converged(r);
      pass('dirty pre-displacement cancellation of a structural journal releases the owner durably; the next scan captures it and the fresh pull delivers');
    }
    {
      const r = reset();
      write(r, 'Alpha/a.md', 'local-a');
      const [id] = ok('freeze', r).frozen;
      killed('send', r, 'hub-commit');
      remote(() => move('a', 'beta', 'moved.md'));
      assert.deepEqual(ok('send', r), { [id]: 'accepted' });
      const a = baseline(r).a;
      assert.deepEqual([a.parent, a.name, a.place, a.content, a.hash], ['alpha', 'a.md', 0, 1, hash('local-a')]);
      assert(!exists(r, 'atlas/Beta/moved.md'));
      assert.deepEqual(ok('freeze', r), idle);
      // The settled pure move now takes the isolated known-ID file-move seam (file-move.md), still physically delivered.
      assert.deepEqual(ok('pull', r), { 'Beta/moved.md': 'completed' });
      assert.equal(read(r, 'atlas/Beta/moved.md'), 'local-a');
      converged(r);
      pass('recovered accepted scan edit settles content only; the remote move of that same entry still needs physical delivery');
    }
    {
      const r = reset();
      const fd = fs.openSync(at(r, 'atlas/Alpha/a.md'), 'r+');
      try {
        remote(() => edit('a', 'alpha-remote'));
        assert.deepEqual(ok('pull', r), { 'Alpha/a.md': 'completed' });
        fs.ftruncateSync(fd, 0); fs.writeSync(fd, 'late', 0, 'utf8'); fs.fsyncSync(fd);
        assert.deepEqual(ok('freeze', r), idle, 'a held late write is not current-baseline scan content');
        ok('collect', r);
        assert.deepEqual(records(r, 'held-requests')[0].operations, [{ op: 'edit', entry: 'a', expected: 0, hash: hash('late') }]);
        assert.equal(records(r, 'held-outcomes')[0].reason, 'stale-content');
        assert.deepEqual(tick(r), { freeze: idle, send: {}, pull: {} });
        converged(r);
        pass('late held-original write goes through the existing collector at its pre-install version, not the live scan');
      } finally { fs.closeSync(fd); }
    }
    {
      const r = reset();
      fs.mkdirSync(at(r, 'atlas/__proto__')); write(r, '__proto__/new.md', 'proto');
      fs.mkdirSync(at(r, 'atlas/constructor')); write(r, 'constructor/c.md', 'ctor');
      write(r, 'toString', 'text');
      assert.equal(ok('freeze', r).frozen.length, 1);
      assert.deepEqual([...queued(r)[0].owners].sort(), ['__proto__', 'constructor', 'tostring']);
      assert.deepEqual(Object.values(ok('send', r)), ['accepted']);
      converged(r);
      assert.equal(Object.getOwnPropertyDescriptor(listing(at(hub, 'atlas')), '__proto__')?.value, 'dir');
      const id = (name) => Object.entries(capture().tree).find(([, e]) => e.name === name)[0];
      write(r, '__proto__/new.md', 'proto-2');
      remote(() => edit(id('c.md'), 'ctor-remote'));
      const t = tick(r);
      assert.deepEqual([Object.values(t.send), t.pull], [['accepted'], { 'constructor/c.md': 'completed' }]);
      fs.unlinkSync(at(r, 'atlas/toString'));
      assert.equal(ok('freeze', r).frozen.length, 1);
      assert.deepEqual(Object.values(ok('send', r)), ['accepted']);
      assert.deepEqual([read(r, 'atlas/__proto__/new.md'), read(r, 'atlas/constructor/c.md')], ['proto-2', 'ctor-remote']);
      converged(r);
      pass('valid special ASCII names (__proto__, constructor, toString) create, edit, pull and delete as ordinary owners');
    }
    {
      const r = reset();
      fs.mkdirSync(at(r, 'atlas/__proto__')); fs.symlinkSync(state(r), at(r, 'atlas/__proto__/link'));
      fs.unlinkSync(at(r, 'atlas/top.md')); write(r, 'Gamma/g.md', 'local-g');
      const out = ok('freeze', r);
      assert.deepEqual([Object.entries(out.stopped), out.structural], [[['__proto__', 'unsupported-kind']], 'incomplete-coverage']);
      assert.deepEqual(owners(r), ['gamma']);
      ok('send', r);
      assert(!capture().tree.top.deleted);
      pass('an unhealthy __proto__ owner is a real stop: structural deletion elsewhere stays blocked');
    }
    for (const problem of ['root', 'config', 'baseline', 'git', 'symlink', 'unreadable', 'incomplete', 'changing']) {
      const r = reset();
      fs.unlinkSync(at(r, 'atlas/top.md')); write(r, 'Gamma/g.md', 'local-g'); write(r, '.DS_Store', 'junk');
      let fault = '';
      if (problem === 'root') { fs.renameSync(at(r, 'atlas'), at(r, 'displaced')); fs.mkdirSync(at(r, 'atlas')); }
      if (problem === 'config') fs.writeFileSync(at(state(r), 'config.json'), JSON.stringify({ threshold: 20 }));
      if (problem === 'baseline') fs.unlinkSync(at(state(r), 'baseline.json'));
      if (problem === 'git') fs.mkdirSync(at(r, 'atlas/Alpha/.git'));
      if (problem === 'symlink') fs.symlinkSync(state(r), at(r, 'atlas/Project/link'));
      if (problem === 'unreadable') fs.chmodSync(at(r, 'atlas/Beta'), 0o000);
      if (problem === 'incomplete') fault = 'incomplete-scan';
      if (problem === 'changing') fault = 'changing-scan';
      let out;
      try { out = ok('freeze', r, fault); } finally { if (problem === 'unreadable') fs.chmodSync(at(r, 'atlas/Beta'), 0o755); }
      const halt = { root: 'root-review', config: 'config-review', baseline: 'baseline-review' }[problem];
      const stopped = { git: { alpha: 'excluded-review' }, symlink: { project: 'unsupported-kind' }, unreadable: { beta: 'io-review:13' },
        changing: { alpha: 'changing-scan' } }[problem];
      if (halt) assert.deepEqual(out, { '*': halt });
      else if (problem === 'incomplete') {
        assert.deepEqual(Object.keys(out.stopped).sort(), ['beta', 'bin.dat', 'gamma', 'project', 'top.md']);
        assert.equal(out.frozen.length, 0);
      } else {
        assert.deepEqual([out.stopped, out.structural], [stopped, 'incomplete-coverage']);
        assert.deepEqual(owners(r), ['gamma'], 'a healthy disjoint edit still proceeds');
      }
      assert(queued(r).every((b) => b.request.operations.every((o) => o.op === 'edit')), 'unhealthy coverage never authorizes deletion');
      ok('send', r);
      assert(!capture().tree.top.deleted);
      assert.equal(read(r, `${problem === 'root' ? 'displaced' : 'atlas'}/.DS_Store`), 'junk');
      pass(`${problem}: unhealthy or incomplete observation cannot infer a deletion`);
    }
    console.log(`PASS ${groups} bounded scan-incoming groups; conservative owner coupling, no daemon, GC, Unicode, concurrency or power-loss proof`);
  } finally {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    for (const r of replicas) fs.rmSync(r, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}
