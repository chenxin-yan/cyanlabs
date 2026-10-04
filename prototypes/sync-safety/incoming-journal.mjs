// THROWAWAY: dependency-scoped incoming subtree journal over real Postgres; tiny ASCII fixtures, serialized workers.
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
import { save, load, admit, receipt } from './scan-fallback.mjs';

const script = fileURLToPath(import.meta.url);
const worker = path.join(path.dirname(script), 'incoming-journal.py');
const at = path.join;
const exists = (...parts) => fs.existsSync(at(...parts));
const pick = (tree, ids) => Object.fromEntries(ids.map((id) => [id, tree[id] ?? null]));
function boundary(point, fault) {
  if (point === fault) process.kill(process.pid, 'SIGKILL');
}
function python(action, replica, input = null, fault = '') {
  return spawnSync('python3', ['-B', worker, action, replica, fault],
    { input: input === null ? '' : JSON.stringify(input), encoding: 'utf8', timeout: 120000 });
}
function guard(replica, baseline) {
  // A known outcome never settles into, and a fresh request never leaves from, a replaced root or changed configuration.
  const s = fs.lstatSync(at(replica, 'atlas'), { bigint: true });
  assert(s.isDirectory() && same([Number(s.dev), Number(s.ino)], baseline.root), 'root identity changed');
  assert.equal(hash(fs.readFileSync(at(replica, 'state', 'config.json'))), baseline.policy, 'configuration changed: review required');
}
function send(replica, hub, fault) {
  // Each durable outbox request recovers by its own identity and settles only its frozen before/after entries.
  const state = at(replica, 'state'), outbox = at(state, 'outbox'), results = {};
  for (const name of fs.readdirSync(outbox).filter((n) => n.endsWith('.json')).sort()) {
    const box = load(outbox, name), ids = Object.keys(box.before);
    repair(hub);
    let outcome = exists(state, 'outcomes', name) ? load(at(state, 'outcomes'), name) : receipt(box.request);
    if (!outcome) {
      const baseline = load(state, 'baseline.json');
      guard(replica, baseline);
      assert(same(pick(baseline.tree, ids), box.before), 'baseline changed: review required');
      for (const op of box.request.operations.filter((o) => o.hash)) {
        assert.equal(store(hub, fs.readFileSync(at(state, `objects/${op.hash}`))), op.hash, 'frozen candidate hash mismatch');
      }
      outcome = admit(box.request);
    }
    boundary('hub-commit', fault);
    repair(hub);
    save(at(state, 'outcomes'), name, outcome);
    boundary('outcome-recorded', fault);
    if (outcome.kind !== 'accepted') { results[box.request.id] = 'conflict-review'; continue; }
    // Merge only the frozen changes against their original baseline; the accepted hub revision may hold undelivered moves.
    const baseline = load(state, 'baseline.json'), current = pick(baseline.tree, ids);
    guard(replica, baseline);
    assert(same(current, box.before) || same(current, box.after), 'baseline changed: review required');
    save(state, 'baseline.json', { ...baseline, tree: { ...baseline.tree, ...box.after } });
    boundary('settled', fault);
    if (exists(state, 'sent', name)) assert.deepEqual(load(at(state, 'sent'), name), { box, outcome }, 'archive identity reused');
    else save(at(state, 'sent'), name, { box, outcome });
    boundary('archived', fault);
    fs.unlinkSync(at(state, 'outcomes', name));
    fs.unlinkSync(at(outbox, name));
    flush(outbox);
    results[box.request.id] = 'accepted';
  }
  return results;
}
function collect(replica, hub, fault, now) {
  // Optional injected capture clock; omitted, the worker reads the real clock exactly as before.
  const child = python('collect', replica, now === undefined ? null : { now });
  assert.equal(child.status, 0, child.stderr);
  const state = at(replica, 'state');
  for (const name of fs.readdirSync(at(state, 'held-requests')).filter((n) => n.endsWith('.json')).sort()) {
    if (exists(state, 'held-outcomes', name)) continue;
    const request = load(at(state, 'held-requests'), name);
    repair(hub);
    let outcome = receipt(request);
    if (!outcome) {
      const digest = request.operations[0].hash;
      assert.equal(store(hub, fs.readFileSync(at(state, `captures/${digest}`))), digest, 'capture hash mismatch');
      outcome = admit(request);
    }
    boundary('held-commit', fault);
    repair(hub); // An accepted capture is not reported until the ordinary hub tree shows it.
    save(at(state, 'held-outcomes'), name, outcome);
  }
  return JSON.parse(child.stdout);
}

export { python, send, collect, guard };

const main = process.argv[1] && path.resolve(process.argv[1]) === script;
if (main && ['--send', '--collect'].includes(process.argv[2])) {
  const [replica, hub, fault = ''] = process.argv.slice(3);
  assert(path.basename(replica).startsWith('os-sync-PROTOTYPE-incoming-'));
  console.log(JSON.stringify(process.argv[2] === '--send' ? send(replica, hub, fault) : collect(replica, hub, fault)));
} else if (main) {
  assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
    { encoding: 'utf8' }).stdout.trim(), 'throwaway', 'refuse a container without the scratch label');
  const root = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-harness-')), hub = at(root, 'hub');
  const replicas = [];
  let ownsSchema = false, groups = 0;
  const pass = (message) => { groups++; console.log(`PASS ${message}`); };
  const counts = () => sql('SELECT (SELECT count(*) FROM directory_revisions), (SELECT count(*) FROM receipts);');
  const read = (r, rel) => fs.readFileSync(at(r, rel), 'utf8');
  const state = (r) => at(r, 'state');
  const baseline = (r) => load(state(r), 'baseline.json').tree;
  const journals = (r) => fs.readdirSync(at(state(r), 'ops')).filter((n) => exists(state(r), 'ops', n, 'journal.json'))
    .map((n) => load(at(state(r), 'ops', n), 'journal.json'));
  const held = (r, keys) => at(state(r), 'ops', journals(r).find((j) => j.keys.join(',') === keys).id, 'held');
  const records = (r, folder) => fs.readdirSync(at(state(r), folder)).filter((n) => n.endsWith('.json')).sort()
    .map((n) => load(at(state(r), folder), n));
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
  function pullChild(r, fault = '', mutate = (tree) => tree) {
    return python('pull', r, { tree: mutate(capture().tree), objects: at(hub, 'objects') }, fault);
  }
  const ok = (r, fault, mutate) => { const c = pullChild(r, fault, mutate); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
  const crash = (r, fault) => { const c = pullChild(r, fault); assert.equal(c.signal, 'SIGKILL', c.stderr + c.stdout); };
  const node = (action, r, fault = '') => spawnSync(process.execPath, [script, action, r, hub, fault], { encoding: 'utf8', timeout: 120000 });
  const done = (action, r) => { const c = node(action, r); assert.equal(c.status, 0, c.stderr); return JSON.parse(c.stdout); };
  const killed = (action, r, fault) => { const c = node(action, r, fault); assert.equal(c.signal, 'SIGKILL', c.stderr); };
  const edit = (entry, body) => ({ id: randomUUID(), op: 'edit', entry, expected: capture().tree[entry].content, hash: store(hub, body) });
  const move = (entry, parent, name) => {
    const tree = capture().tree;
    return { id: randomUUID(), op: 'move', entry, parent, name, from: location(tree, entry), to: location(tree, parent) };
  };
  const create = (entry, parent, name, body) => ({ id: randomUUID(), op: 'create', entry, parent, name,
    ...(body === undefined ? { kind: 'dir', hash: null } : { hash: store(hub, body) }), to: location(capture().tree, parent) });
  const remove = (entry) => ({ id: randomUUID(), op: 'delete', entry, expected: subtree(capture().tree, entry) });
  function remote(...requests) {
    for (const make of requests) assert.equal(submit(make()).kind, 'accepted');
    repair(hub);
  }
  const outbox = (r, id) => load(at(state(r), 'outbox'), `${id}.json`);
  function freeze(r, id, changes) {
    // Harness-built multi-owner edit batch in the shared outbox format; scan-incoming.mjs derives real scans.
    const tree = baseline(r), ids = changes.map(([entry]) => entry);
    let next = tree;
    const operations = changes.map(([entry, rel, body]) => {
      fs.writeFileSync(at(r, 'atlas', rel), body);
      const operation = { op: 'edit', entry, expected: tree[entry].content, hash: store(state(r), body) };
      next = decide(next, operation).tree;
      return operation;
    });
    const owners = [...new Set(changes.map(([, rel]) => rel.split('/')[0].toLowerCase()))];
    save(at(state(r), 'outbox'), `${id}.json`, { request: { id, operations }, owners, before: pick(tree, ids), after: pick(next, ids), structure: [] });
    return outbox(r, id);
  }
  function reset() {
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
    const r = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-incoming-'));
    replicas.push(r);
    fs.cpSync(at(hub, 'atlas'), at(r, 'atlas'), { recursive: true });
    for (const folder of ['ops', 'objects', 'captures', 'held-requests', 'held-outcomes', 'outbox', 'outcomes', 'sent']) fs.mkdirSync(at(state(r), folder), { recursive: true });
    const config = JSON.stringify({ threshold: 10 });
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
      const r = reset(), tree = capture().tree;
      const folder = (extra) => decide(tree, { op: 'create', entry: 'folder', parent: 'root', name: 'Folder', to: location(tree, 'root'), ...extra });
      assert.equal(folder({ kind: 'dir', hash: null }).tree.folder.kind, 'dir');
      assert.equal(folder({ hash: hash('x') }).tree.folder.kind, 'file');
      assert.equal(folder({ kind: 'dir', hash: hash('x') }).reason, 'unsupported-kind');
      assert.equal(folder({ kind: 'symlink', hash: null }).reason, 'unsupported-kind');
      remote(() => edit('a', 'alpha-remote'), () => create('newbin', 'root', 'new.bin', Buffer.from([1, 0, 254])), () => remove('top'),
        () => move('bin', 'project', 'bin.dat'), () => create('fresh', 'project', 'Fresh'), () => create('leaf', 'fresh', 'leaf.md', 'leaf'),
        () => remove('empty'), () => create('void', 'root', 'Void'));
      assert.equal(capture().tree.fresh.kind, 'dir');
      const alphaInode = fs.statSync(at(r, 'atlas/Alpha')).ino, subInode = fs.statSync(at(r, 'atlas/Alpha/Sub')).ino;
      assert.deepEqual(ok(r), { 'Alpha/a.md': 'completed', 'bin.dat,project': 'completed', 'new.bin': 'completed', 'top.md': 'completed', void: 'completed' });
      assert.deepEqual([fs.statSync(at(r, 'atlas/Alpha')).ino, fs.statSync(at(r, 'atlas/Alpha/Sub')).ino], [alphaInode, subInode],
        'a stationary content edit replaces only its file');
      converged(r);
      assert.deepEqual(fs.readFileSync(at(r, 'atlas/Project/bin.dat')), Buffer.from([0, 255, 1]));
      assert.deepEqual(fs.readdirSync(at(r, 'atlas/Void')), []);
      assert.equal(read(held(r, 'top.md'), 'top.md'), 'top');
      assert(fs.statSync(at(held(r, 'bin.dat,project'), 'Project/Empty')).isDirectory());
      const before = counts();
      assert.deepEqual(ok(r), {});
      assert.equal(counts(), before);
      pass('dir-kind create admits a descendant; one head delivers file/binary create/delete/move, nested and empty dirs as five components, a stationary edit as one file; originals held');
    }
    {
      const r = reset();
      const box = freeze(r, 'edit-before-move', [['a', 'Alpha/a.md', 'local-a']]);
      remote(() => move('a', 'beta', 'moved.md'));
      assert.deepEqual(done('--send', r), { 'edit-before-move': 'accepted' });
      assert.equal(baseline(r).a.parent, 'alpha', 'edit settlement cannot acknowledge an undelivered move');
      assert.equal(baseline(r).a.name, 'a.md');
      assert.equal(baseline(r).a.place, box.before.a.place);
      assert.equal(baseline(r).a.hash, hash('local-a'));
      assert.equal(baseline(r).a.content, 1);
      assert.equal(read(r, 'atlas/Alpha/a.md'), 'local-a');
      assert(!exists(r, 'atlas/Beta/moved.md'));
      // The settled pure move now takes the isolated known-ID file-move seam (file-move.md), still physically delivered.
      assert.deepEqual(ok(r), { 'Beta/moved.md': 'completed' });
      assert.equal(journals(r)[0].source, 'Alpha/a.md');
      converged(r);
      assert.equal(receipt(box.request).kind, 'accepted');
      assert.equal(receipt(box.request).generation, 12);
      pass('accepted local edit settles content only; an unrelated hub move of that same entry still requires physical delivery');
    }
    {
      const r = reset();
      remote(() => move('gamma', 'root', 'Delta'), () => move('sub', 'beta', 'Sub'), () => move('project', 'root', 'project'));
      assert.deepEqual(ok(r), { 'delta,gamma': 'completed', 'alpha,beta': 'completed', project: 'completed' });
      converged(r);
      remote(() => move('b', 'beta', 'B.md'), () => move('a', 'alpha', 'A.md'));
      // Case-only known-ID file renames are isolated file moves (file-move.md); folder moves above stay whole-owner.
      assert.deepEqual(ok(r), { 'Alpha/A.md': 'completed', 'Beta/B.md': 'completed' });
      converged(r);
      pass('top-level, cross-root and case-only folder/file moves converge; cross-root moves connect source and destination owners');
    }
    for (const fault of ['staged', 'planned', 'held-one', 'held', 'published-one', 'published', 'baseline', 'complete']) {
      const r = reset();
      remote(() => move('sub', 'beta', 'Sub'), () => edit('deep', 'deep-remote'));
      crash(r, fault);
      assert.deepEqual(ok(r), fault === 'complete' ? {} : { 'alpha,beta': 'completed' });
      converged(r);
      assert.equal(journals(r).filter((j) => j.phase === 'complete').length, 1);
      fs.writeFileSync(at(r, 'atlas/Beta/Sub/deep.md'), 'later-local');
      fs.mkdirSync(at(r, 'atlas/Alpha/Sub'));
      fs.writeFileSync(at(r, 'atlas/Alpha/Sub/again.md'), 'recreated');
      assert.deepEqual(ok(r), {});
      remote(() => edit('g', 'gamma-2'));
      assert.deepEqual(ok(r), { 'Gamma/g.md': 'completed' });
      assert.equal(read(r, 'atlas/Beta/Sub/deep.md'), 'later-local');
      assert.equal(read(r, 'atlas/Alpha/Sub/again.md'), 'recreated');
      assert.equal(journals(r).filter((j) => j.phase === 'complete').length, 2);
      pass(`${fault}: fresh-process SIGKILL recovery finishes one cross-root operation; receipt replay leaves later saves and recreations alone`);
    }
    {
      const r = reset();
      remote(() => move('sub', 'beta', 'Sub'));
      crash(r, 'held-one');
      fs.mkdirSync(at(r, 'atlas/Alpha'));
      fs.writeFileSync(at(r, 'atlas/Alpha/new.md'), 'new occupant');
      remote(() => edit('g', 'gamma-2'));
      assert.deepEqual(ok(r), { 'alpha,beta': 'changed-tree', 'Gamma/g.md': 'completed' });
      assert.deepEqual(ok(r), { 'alpha,beta': 'changed-tree' });
      assert.equal(read(r, 'atlas/Alpha/new.md'), 'new occupant');
      assert.equal(read(r, 'atlas/Beta/b.md'), 'beta-b');
      assert.equal(read(held(r, 'alpha,beta'), 'Alpha/Sub/deep.md'), 'deep');
      assert.equal(baseline(r).sub.parent, 'alpha');
      pass('source recreated after partial displacement: same operation stops, keeps the newer occupant and held original; gamma still advances');
    }
    {
      const r = reset();
      remote(() => move('sub', 'beta', 'Sub'));
      crash(r, 'published-one');
      fs.renameSync(at(r, 'atlas/Alpha'), at(r, 'moved-by-user'));
      fs.mkdirSync(at(r, 'atlas/Alpha'));
      fs.writeFileSync(at(r, 'atlas/Alpha/new.md'), 'replacement');
      assert.deepEqual(ok(r), { 'alpha,beta': 'missing-staged-review' });
      assert.equal(read(r, 'atlas/Alpha/new.md'), 'replacement');
      assert.equal(journals(r)[0].phase, 'held');
      assert.equal(baseline(r).sub.parent, 'alpha');
      pass('ambiguous publication with missing staging and a replaced destination stops for review instead of guessing success');
    }
    {
      const r = reset();
      remote(() => move('sub', 'beta', 'Sub'));
      assert.deepEqual(ok(r, 'occupy-at-publish'), { 'alpha,beta': 'occupied' });
      assert.deepEqual(fs.readdirSync(at(r, 'atlas/Alpha')), []);
      remote(() => edit('g', 'gamma-2'));
      assert.deepEqual(ok(r), { 'alpha,beta': 'occupied', 'Gamma/g.md': 'completed' });
      assert.equal(read(held(r, 'alpha,beta'), 'Alpha/a.md'), 'alpha-a');
      fs.rmdirSync(at(r, 'atlas/Alpha'));
      assert.deepEqual(ok(r), { 'alpha,beta': 'completed' });
      converged(r);
      pass('destination created after the last check: native exclusive rename refuses it; after disjoint gamma advances the baseline, the pinned operation resumes once the occupant leaves');
    }
    {
      const r = reset();
      remote(() => move('sub', 'beta', 'Sub'));
      crash(r, 'planned');
      const saved = load(state(r), 'baseline.json');
      save(state(r), 'baseline.json', { ...saved, tree: { ...saved.tree, deep: { ...saved.tree.deep, content: 5 } } });
      assert.deepEqual(ok(r), { 'alpha,beta': 'baseline-review' });
      assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep');
      assert.equal(journals(r)[0].phase, 'planned');
      assert.deepEqual(fs.readdirSync(held(r, 'alpha,beta')), []);
      pass('a changed touched baseline stops journal recovery before any displacement or publication');
    }
    {
      const r = reset();
      remote(() => create('notes', 'root', 'Notes'));
      fs.mkdirSync(at(r, 'atlas/notes'));
      fs.writeFileSync(at(r, 'atlas/notes/local.md'), 'local');
      assert.deepEqual(ok(r), { notes: 'pending-local' });
      assert.equal(read(r, 'atlas/notes/local.md'), 'local');
      assert.equal(journals(r).length, 0);
      pass('pre-existing case-fold alias of an incoming create stops before planning a journal');
    }
    {
      const r = reset();
      remote(() => move('sub', 'beta', 'Sub'));
      crash(r, 'published');
      fs.unlinkSync(at(state(r), 'baseline.json'));
      assert.deepEqual(ok(r), { '*': 'baseline-review' });
      assert.equal(journals(r)[0].phase, 'published');
      assert.equal(read(held(r, 'alpha,beta'), 'Alpha/a.md'), 'alpha-a');
      assert(!exists(state(r), 'baseline.json'));
      pass('lost baseline after publication halts recovery; journal and held originals are not used to reconstruct it');
    }
    for (const change of ['dirty', 'new', 'missing']) {
      const r = reset();
      // Explicit structural component: the Alpha create routes Alpha through the conservative whole-owner journal.
      remote(() => edit('deep', 'deep-remote'), () => create('fresh', 'alpha', 'Fresh'), () => edit('g', 'gamma-2'));
      if (change === 'dirty') fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'local-edit');
      if (change === 'new') fs.writeFileSync(at(r, 'atlas/Alpha/Sub/new.md'), 'local-new');
      if (change === 'missing') fs.unlinkSync(at(r, 'atlas/Alpha/Sub/deep.md'));
      const local = listing(at(r, 'atlas/Alpha'));
      assert.deepEqual(ok(r), { alpha: 'pending-local', 'Gamma/g.md': 'completed' });
      assert.deepEqual(listing(at(r, 'atlas/Alpha')), local);
      assert.equal(read(r, 'atlas/Gamma/g.md'), 'gamma-2');
      assert.deepEqual(journals(r).map((j) => j.keys.join(',')), ['gamma']);
      pass(`${change} local descendant stops only its structural component before displacement; disjoint gamma file installs`);
    }
    {
      const r = reset();
      fs.mkdirSync(at(r, 'atlas/Gamma/.git'));
      fs.writeFileSync(at(r, 'atlas/Gamma/.git/config'), 'local git');
      fs.mkdirSync(at(r, 'atlas/Beta/.git'));
      fs.writeFileSync(at(r, 'atlas/Beta/.git/sentinel'), 'unrelated git');
      fs.writeFileSync(at(r, 'atlas/.DS_Store'), 'junk');
      remote(() => edit('g', 'gamma-2'), () => move('gamma', 'root', 'Delta'), () => edit('deep', 'deep-2'));
      assert.deepEqual(ok(r), { 'delta,gamma': 'excluded-review', 'Alpha/Sub/deep.md': 'completed' });
      assert.equal(read(r, 'atlas/Gamma/.git/config'), 'local git');
      assert.equal(read(r, 'atlas/Gamma/g.md'), 'gamma');
      assert(!exists(r, 'atlas/Delta'));
      assert.equal(read(r, 'atlas/Beta/.git/sentinel'), 'unrelated git');
      assert.equal(read(r, 'atlas/.DS_Store'), 'junk');
      assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep-2');
      pass('existing .git blocks a folder move before displacement; unrelated excluded material survives a stationary file delivery');
    }
    for (const fault of ['git-before-hold', 'git-in-held']) {
      const r = reset();
      // Explicit structural component: a stationary-only edit never displaces its folder, so these faults need a create.
      remote(() => edit('g', 'gamma-2'), () => create('fresh', 'gamma', 'Fresh'));
      assert.deepEqual(ok(r, fault), { gamma: 'excluded-review' });
      assert.equal(journals(r)[0].phase, fault === 'git-before-hold' ? 'cancelled' : 'held');
      const git = fault === 'git-before-hold' ? at(r, 'atlas/Gamma/.git') : at(held(r, 'gamma'), 'Gamma/.git');
      assert(fs.statSync(git).isDirectory());
      assert.deepEqual(ok(r), { gamma: 'excluded-review' });
      assert.equal(journals(r).length, 1);
      assert.equal(baseline(r).g.hash, hash('gamma'));
      if (fault === 'git-in-held') assert(!exists(r, 'atlas/Gamma'), 'held tree stays pinned; visibility gap is explicit');
      pass(`${fault}: late .git stops without deletion or relocation-as-success; ${fault === 'git-before-hold' ? 'undisplaced plan is cancelled' : 'held operation stays pinned'}`);
    }
    for (const problem of ['root', 'config', 'baseline', 'corrupt', 'name', 'collision', 'symlink']) {
      const r = reset();
      remote(() => edit('g', 'gamma-2'));
      let mutate;
      if (problem === 'root') { fs.renameSync(at(r, 'atlas'), at(r, 'displaced')); fs.mkdirSync(at(r, 'atlas')); }
      if (problem === 'config') fs.writeFileSync(at(state(r), 'config.json'), JSON.stringify({ threshold: 20 }));
      if (problem === 'baseline') fs.unlinkSync(at(state(r), 'baseline.json'));
      if (problem === 'corrupt') fs.writeFileSync(at(hub, `objects/${hash('gamma-2')}`), 'damaged');
      if (problem === 'name') mutate = (t) => ({ ...t, g: { ...t.g, name: '..' } });
      if (problem === 'collision') mutate = (t) => ({ ...t, g2: { ...t.g, name: 'G.MD' } });
      if (problem === 'symlink') {
        // The stationary target itself is a symlink; an untouched symlink sibling is covered in stationary-files.mjs.
        fs.renameSync(at(r, 'atlas/Gamma/g.md'), at(r, 'outside-g.md'));
        fs.symlinkSync(at(r, 'outside-g.md'), at(r, 'atlas/Gamma/g.md'));
      }
      const expected = { root: { '*': 'root-review' }, config: { '*': 'config-review' }, baseline: { '*': 'baseline-review' },
        corrupt: { 'Gamma/g.md': 'incoming-hash-review' }, name: { gamma: 'unsupported-name' }, collision: { gamma: 'collision-review' },
        symlink: { 'Gamma/g.md': 'unsupported-kind' } }[problem];
      assert.deepEqual(ok(r, '', mutate), expected);
      assert.equal(read(r, problem === 'root' ? 'displaced/Gamma/g.md' : 'atlas/Gamma/g.md'), 'gamma');
      if (problem === 'symlink') assert(fs.lstatSync(at(r, 'atlas/Gamma/g.md')).isSymbolicLink());
      assert.equal(journals(r).length, 0);
      pass(`${problem}: incoming delivery halts before a journal or displacement`);
    }
    {
      const r = reset();
      const box = freeze(r, 'batch-conflict', [['a', 'Alpha/a.md', 'local-a'], ['b', 'Beta/b.md', 'local-b']]);
      remote(() => edit('b', 'remote-b'));
      assert.deepEqual(done('--send', r), { 'batch-conflict': 'conflict-review' });
      assert.equal(receipt(box.request).reason, 'stale-content');
      remote(() => edit('a', 'remote-a'), () => edit('deep', 'deep-2'), () => edit('g', 'gamma-2'));
      const alphaInode = fs.statSync(at(r, 'atlas/Alpha')).ino;
      assert.deepEqual(ok(r), { 'Alpha/a.md': 'fenced', 'Alpha/Sub/deep.md': 'completed', 'Beta/b.md': 'fenced', 'Gamma/g.md': 'completed' });
      assert.equal(fs.statSync(at(r, 'atlas/Alpha')).ino, alphaInode);
      fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'newer-live');
      remote(() => edit('g', 'gamma-3'));
      assert.deepEqual(ok(r), { 'Alpha/a.md': 'fenced', 'Beta/b.md': 'fenced', 'Gamma/g.md': 'completed' });
      const before = counts();
      assert.deepEqual(done('--send', r), { 'batch-conflict': 'conflict-review' });
      assert.equal(counts(), before);
      assert.deepEqual(outbox(r, 'batch-conflict'), box);
      assert.equal(read(r, `state/objects/${hash('local-a')}`), 'local-a');
      assert.equal(read(r, `state/objects/${hash('local-b')}`), 'local-b');
      assert.equal(read(r, 'atlas/Alpha/a.md'), 'newer-live');
      assert.equal(read(r, 'atlas/Beta/b.md'), 'local-b');
      assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep-2');
      assert.equal(read(r, 'atlas/Gamma/g.md'), 'gamma-3');
      assert.deepEqual([baseline(r).a.content, baseline(r).b.content], [0, 0]);
      pass('conflicted two-owner edit batch protects both explicit targets without splitting its intent; a same-owner sibling and gamma advance over two heads');
    }
    {
      const r = reset();
      const box = freeze(r, 'alpha-conflict', [['a', 'Alpha/a.md', 'local-a']]);
      remote(() => edit('a', 'remote-a'));
      assert.deepEqual(done('--send', r), { 'alpha-conflict': 'conflict-review' });
      remote(() => move('sub', 'beta', 'Sub'), () => edit('g', 'gamma-2'));
      assert.deepEqual(ok(r), { 'alpha,beta': 'fenced', 'Gamma/g.md': 'completed' });
      assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep');
      assert(!exists(r, 'atlas/Beta/Sub'));
      assert.equal(baseline(r).sub.parent, 'alpha');
      assert.deepEqual(outbox(r, 'alpha-conflict'), box);
      assert.equal(read(r, `state/objects/${hash('local-a')}`), 'local-a');
      assert.equal(read(r, 'atlas/Alpha/a.md'), 'local-a');
      assert.equal(read(r, 'atlas/Gamma/g.md'), 'gamma-2');
      pass('conflicted Alpha-only batch fences an incoming Alpha->Beta move on both sides; no source deletion or destination creation applies');
    }
    {
      const r = reset();
      const fd = fs.openSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'r+');
      try {
        remote(() => remove('alpha'));
        assert.deepEqual(ok(r), { alpha: 'completed' });
        converged(r);
        assert(['alpha', 'a', 'sub', 'deep'].every((id) => baseline(r)[id].deleted));
        assert.equal(read(held(r, 'alpha'), 'Alpha/a.md'), 'alpha-a');
        fs.ftruncateSync(fd, 0); fs.writeSync(fd, 'late-deep', 0, 'utf8'); fs.fsyncSync(fd);
        done('--collect', r);
        assert.deepEqual(records(r, 'held-requests')[0].operations, [{ op: 'edit', entry: 'deep', expected: 0, hash: hash('late-deep') }]);
        assert.equal(records(r, 'held-outcomes')[0].reason, 'entry-deleted');
        assert(capture().tree.deep.deleted);
        fs.mkdirSync(at(r, 'atlas/Alpha'));
        fs.writeFileSync(at(r, 'atlas/Alpha/new.md'), 'recreated');
        const before = counts();
        assert.deepEqual(ok(r), {});
        done('--collect', r);
        assert.equal(counts(), before);
        assert.equal(read(r, 'atlas/Alpha/new.md'), 'recreated');
        assert.equal(read(held(r, 'alpha'), 'Alpha/Sub/deep.md'), 'late-deep');
        pass('accepted nonempty owner deletion is held, not erased; late descendant edit keeps its original version as entry-deleted; recreation survives replay');
      } finally { fs.closeSync(fd); }
    }
    {
      const r = reset();
      const fd = fs.openSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'r+');
      try {
        // Isolated regular-file deletion (file-delete.md): an unrelated dirty sibling must neither block nor be swept up.
        fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'dirty-sibling');
        const inodes = () => ['Alpha', 'Alpha/Sub', 'Alpha/a.md'].map((rel) => fs.lstatSync(at(r, 'atlas', rel)).ino);
        const kept = inodes(), original = fs.fstatSync(fd).ino;
        remote(() => remove('deep'));
        assert.deepEqual(capture().tree.deep, { ...baseline(r).deep, deleted: true, place: 1 });
        assert.deepEqual(ok(r), { 'Alpha/Sub/deep.md': 'completed' });
        assert.deepEqual(inodes(), kept, 'hub deletion removes only its file');
        assert(!exists(r, 'atlas/Alpha/Sub/deep.md'));
        assert.equal(fs.lstatSync(at(state(r), 'ops', journals(r)[0].id, 'held', 'deep.md')).ino, original, 'actual original retained');
        assert.deepEqual(baseline(r).deep, capture().tree.deep);
        assert.equal(read(r, 'atlas/Alpha/a.md'), 'dirty-sibling');
        fs.ftruncateSync(fd, 0); fs.writeSync(fd, 'late-deep', 0, 'utf8'); fs.fsyncSync(fd);
        done('--collect', r);
        const [request] = records(r, 'held-requests');
        assert.deepEqual(request.operations, [{ op: 'edit', entry: 'deep', expected: 0, hash: hash('late-deep') }]);
        assert.deepEqual(records(r, 'held-outcomes').map((o) => o.reason), ['entry-deleted']);
        assert.equal(receipt(request).reason, 'entry-deleted');
        assert(capture().tree.deep.deleted, 'a late capture does not resurrect or rebase the deleted entry');
        assert(!exists(hub, 'atlas/Alpha/Sub/deep.md'));
        assert.equal(read(r, `state/captures/${hash('late-deep')}`), 'late-deep');
        assert.equal(read(hub, `objects/${hash('late-deep')}`), 'late-deep');
        const before = counts();
        done('--collect', r);
        assert.equal(counts(), before);
        assert.equal(records(r, 'held-requests').length, 1);
        assert.deepEqual(ok(r), {});
        assert(!exists(r, 'atlas/Alpha/Sub/deep.md'));
        pass('isolated hub file deletion beside a dirty sibling retains its inode; a late descriptor write is captured at its pre-delete version and rejected entry-deleted');
      } finally { fs.closeSync(fd); }
    }
    for (const intervening of [false, true]) {
      const r = reset();
      const fd = fs.openSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'r+');
      try {
        // Isolated known-ID file move (file-move.md) beside a dirty sibling; a descriptor stays open on the original.
        fs.writeFileSync(at(r, 'atlas/Alpha/a.md'), 'dirty-sibling');
        const inodes = () => ['Alpha', 'Alpha/Sub', 'Alpha/a.md', 'Beta', 'Beta/b.md'].map((rel) => fs.lstatSync(at(r, 'atlas', rel)).ino);
        const kept = inodes(), original = fs.fstatSync(fd).ino;
        remote(() => move('deep', 'beta', 'moved.md'));
        assert.deepEqual(capture().tree.deep, { ...baseline(r).deep, parent: 'beta', name: 'moved.md', place: 1 });
        assert.deepEqual(ok(r), { 'Beta/moved.md': 'completed' });
        assert.deepEqual(inodes(), kept, 'hub move changes only its two names');
        assert(!exists(r, 'atlas/Alpha/Sub/deep.md'));
        assert.equal(read(r, 'atlas/Beta/moved.md'), 'deep');
        const [j] = journals(r), retained = at(state(r), 'ops', j.id, 'held');
        assert.equal(fs.lstatSync(at(retained, 'deep.md')).ino, original, 'actual original retained under its source name');
        assert.notEqual(fs.lstatSync(at(r, 'atlas/Beta/moved.md')).ino, original, 'published bytes are not the held inode');
        assert.deepEqual(baseline(r).deep, capture().tree.deep);
        assert.equal(read(r, 'atlas/Alpha/a.md'), 'dirty-sibling');
        if (intervening) remote(() => edit('deep', 'remote-deep'));
        fs.ftruncateSync(fd, 0); fs.writeSync(fd, 'late-deep', 0, 'utf8'); fs.fsyncSync(fd);
        done('--collect', r);
        const [request] = records(r, 'held-requests');
        assert.deepEqual(request.operations, [{ op: 'edit', entry: 'deep', expected: 0, hash: hash('late-deep') }]);
        assert.equal(read(r, `state/captures/${hash('late-deep')}`), 'late-deep');
        assert.equal(read(hub, `objects/${hash('late-deep')}`), 'late-deep');
        if (intervening) {
          assert.deepEqual(records(r, 'held-outcomes').map((o) => o.reason), ['stale-content']);
          assert.equal(receipt(request).reason, 'stale-content');
          assert.equal(capture().tree.deep.hash, hash('remote-deep'));
          assert.equal(read(hub, 'atlas/Beta/moved.md'), 'remote-deep');
        } else {
          assert.deepEqual(records(r, 'held-outcomes').map((o) => o.kind), ['accepted']);
          const d = capture().tree.deep;
          assert.deepEqual([d.parent, d.name, d.place, d.content, d.hash], ['beta', 'moved.md', 1, 1, hash('late-deep')]);
          assert.equal(read(hub, 'atlas/Beta/moved.md'), 'late-deep', 'accepted at the known ID\'s moved hub path');
        }
        assert(!exists(hub, 'atlas/Alpha/Sub/deep.md'), 'no rebase or resurrection at the original path');
        const before = counts();
        done('--collect', r);
        assert.equal(counts(), before);
        assert.equal(records(r, 'held-requests').length, 1);
        assert.deepEqual(ok(r), { 'Beta/moved.md': 'completed' });
        assert.equal(read(r, 'atlas/Beta/moved.md'), intervening ? 'remote-deep' : 'late-deep');
        assert.deepEqual(baseline(r).deep, capture().tree.deep);
        assert(!exists(r, 'atlas/Alpha/Sub/deep.md'));
        assert.equal(read(retained, 'deep.md'), 'late-deep', 'exact late bytes stay retained');
        assert.equal(read(r, 'atlas/Alpha/a.md'), 'dirty-sibling');
        pass(`isolated known-ID hub move beside a dirty sibling retains its inode; a late descriptor write at the original revision is ${
          intervening ? 'stale-content after an intervening hub edit, exact bytes preserved' : 'accepted at the moved hub path'}`);
      } finally { fs.closeSync(fd); }
    }
    {
      const r = reset();
      const box = freeze(r, 'batch-uncertain', [['a', 'Alpha/a.md', 'local-a']]);
      // Structural remote change in the same owner: an edit-only request still fences whole-owner delivery.
      remote(() => create('fresh', 'alpha', 'Fresh'));
      killed('--send', r, 'hub-commit');
      assert.equal(receipt(box.request).generation, 12);
      assert.deepEqual(ok(r), { alpha: 'fenced' });
      assert.deepEqual(done('--send', r), { 'batch-uncertain': 'accepted' });
      assert(!exists(state(r), 'outbox', 'batch-uncertain.json'));
      assert.equal(records(r, 'sent')[0].outcome.generation, capture().generation);
      assert.equal(baseline(r).a.hash, hash('local-a'));
      assert(!baseline(r).fresh, 'equal receipt/head generation is not delivery');
      assert.deepEqual(ok(r), { alpha: 'completed' });
      converged(r);
      remote(() => edit('g', 'gamma-2'));
      assert.deepEqual(ok(r), { 'Gamma/g.md': 'completed' });
      pass('uncertain outgoing outcome fences its owner until receipt recovery; settled head generation still leaves remote entries to deliver');
    }
    for (const fault of ['', 'held-commit']) {
      const r = reset();
      const fd = fs.openSync(at(r, 'atlas/Alpha/a.md'), 'r+');
      try {
        remote(() => edit('a', 'alpha-remote'));
        assert.deepEqual(ok(r), { 'Alpha/a.md': 'completed' });
        fs.ftruncateSync(fd, 0); fs.writeSync(fd, 'late', 0, 'utf8'); fs.fsyncSync(fd);
        if (fault) killed('--collect', r, fault);
        done('--collect', r);
        const [request] = records(r, 'held-requests');
        assert.deepEqual(request.operations, [{ op: 'edit', entry: 'a', expected: 0, hash: hash('late') }]);
        assert.equal(records(r, 'held-requests').length, 1);
        assert.deepEqual(records(r, 'held-outcomes').map((o) => o.reason), ['stale-content']);
        assert.equal(receipt(request).kind, 'conflict');
        assert.equal(read(r, `state/captures/${hash('late')}`), 'late');
        assert.equal(read(hub, `objects/${hash('late')}`), 'late');
        assert.equal(read(r, 'atlas/Alpha/a.md'), 'alpha-remote');
        assert.equal(capture().tree.a.hash, hash('alpha-remote'));
        assert.equal(read(held(r, 'alpha'), 'a.md'), 'late', 'the file journal holds only the original file');
        const before = counts();
        done('--collect', r);
        assert.equal(counts(), before);
        assert.equal(records(r, 'held-requests').length, 1);
        pass(`late held-file write${fault ? ` with SIGKILL at ${fault}` : ''}: exact bytes captured at pre-install version produce one real stale hub conflict`);
      } finally { fs.closeSync(fd); }
    }
    {
      const r = reset();
      const fd = fs.openSync(at(r, 'atlas/Alpha/Sub/deep.md'), 'r+');
      try {
        // Explicit structural component: only whole-owner replacement sweeps up an unchanged descendant.
        remote(() => edit('a', 'alpha-remote'), () => create('fresh', 'alpha', 'Fresh'));
        assert.deepEqual(ok(r), { alpha: 'completed' });
        fs.ftruncateSync(fd, 0); fs.writeSync(fd, 'late-deep', 0, 'utf8'); fs.fsyncSync(fd);
        done('--collect', r);
        const [request] = records(r, 'held-requests');
        assert.deepEqual(request.operations, [{ op: 'edit', entry: 'deep', expected: 0, hash: hash('late-deep') }]);
        assert.equal(records(r, 'held-outcomes')[0].kind, 'accepted');
        assert.equal(read(hub, 'atlas/Alpha/Sub/deep.md'), 'late-deep', 'accepted capture reported only after hub tree repair');
        assert.equal(read(r, 'atlas/Alpha/Sub/deep.md'), 'deep');
        assert.deepEqual(ok(r), { 'Alpha/Sub/deep.md': 'completed' });
        converged(r);
        pass('late write to an unchanged descendant held by structural whole-subtree replacement is still current: accepted, materialized, then delivered as a file');
      } finally { fs.closeSync(fd); }
    }
    {
      const r = reset();
      const fd = fs.openSync(at(r, 'atlas/Alpha/a.md'), 'r+');
      try {
        remote(() => edit('a', 'alpha-remote'));
        assert.deepEqual(ok(r), { 'Alpha/a.md': 'completed' });
        fs.ftruncateSync(fd, 0); fs.writeSync(fd, 'late', 0, 'utf8'); fs.fsyncSync(fd);
        fs.writeFileSync(at(state(r), `captures/${hash('late')}`), 'damaged');
        const before = counts();
        assert.deepEqual(Object.values(done('--collect', r)), ['capture-corrupt-review']);
        assert.equal(records(r, 'held-requests').length, 0);
        assert.equal(read(r, `state/captures/${hash('late')}`), 'damaged');
        assert.equal(read(held(r, 'alpha'), 'a.md'), 'late');
        assert.equal(counts(), before);
        pass('a damaged existing capture object stops capture without a request or overwriting the evidence');
      } finally { fs.closeSync(fd); }
    }
    for (const problem of ['root', 'config']) {
      const r = reset();
      const box = freeze(r, 'batch-guard', [['a', 'Alpha/a.md', 'local-a']]);
      killed('--send', r, 'hub-commit');
      if (problem === 'root') { fs.renameSync(at(r, 'atlas'), at(r, 'displaced')); fs.mkdirSync(at(r, 'atlas')); }
      else fs.writeFileSync(at(state(r), 'config.json'), JSON.stringify({ threshold: 20 }));
      const c = node('--send', r);
      assert.notEqual(c.status, 0);
      assert.match(c.stderr, problem === 'root' ? /root identity changed/ : /configuration changed/);
      assert.equal(load(at(state(r), 'outcomes'), 'batch-guard.json').kind, 'accepted');
      assert.deepEqual(outbox(r, 'batch-guard'), box);
      assert.equal(read(r, `state/objects/${hash('local-a')}`), 'local-a');
      assert.equal(baseline(r).a.hash, hash('alpha-a'));
      pass(`${problem} change: a recovered accepted outgoing outcome is recorded but not settled into the baseline`);
    }
    {
      const r = reset();
      const fd = fs.openSync(at(r, 'atlas/Alpha/a.md'), 'r+');
      try {
        // Explicit structural component so the whole owner, including a.md, is held; the file variant is in stationary-files.mjs.
        remote(() => edit('deep', 'deep-2'), () => create('fresh', 'alpha', 'Fresh'));
        crash(r, 'held');
        fs.writeSync(fd, 'L', 0, 'utf8'); fs.fsyncSync(fd);
        assert.deepEqual(ok(r), { alpha: 'changed-held-review' });
        assert.equal(read(held(r, 'alpha'), 'Alpha/a.md'), 'Llpha-a');
        assert.equal(baseline(r).deep.hash, hash('deep'));
        assert(!exists(r, 'atlas/Alpha'));
        pass('held original changed before publication pins the operation and its bytes instead of publishing over them');
      } finally { fs.closeSync(fd); }
    }
    console.log(`PASS ${groups} bounded incoming-journal groups; stationary files alone, structural owners whole, no tree GC, Unicode, concurrency or power-loss proof`);
  } finally {
    if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
    for (const r of replicas) fs.rmSync(r, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}
