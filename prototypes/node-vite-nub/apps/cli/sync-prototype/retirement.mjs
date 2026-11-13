// THROWAWAY: one completed installation, private files, injected clock; not production GC.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hash } from './hub-commit.mjs';

const script = fileURLToPath(import.meta.url);
const installer = fileURLToPath(new URL('./retained-install.ts', import.meta.url));
const at = (root, name) => path.join(root, name);
const read = (file) => fs.readFileSync(file, 'utf8');
const journal = (root) => JSON.parse(read(at(root, 'retirement.json')));
const identity = (stat) => [String(stat.dev), String(stat.ino)];
function flush(file) {
  const fd = fs.openSync(file, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function save(root, state, fault) {
  const temporary = at(root, 'retirement.tmp');
  fs.writeFileSync(temporary, JSON.stringify(state));
  if (fault === 'journal-capacity') throw Object.assign(new Error('injected journal ENOSPC'), { code: 'ENOSPC' });
  flush(temporary);
  fs.renameSync(temporary, at(root, 'retirement.json'));
  flush(root);
}
function checkpoint(name, fault) {
  if (name === fault) process.kill(process.pid, 'SIGKILL');
}
function store(root, bytes, fault) {
  const digest = hash(bytes);
  const folder = at(root, 'captures');
  const target = at(folder, digest);
  if (!fs.existsSync(target)) {
    const temporary = at(folder, 'staging');
    fs.writeFileSync(temporary, bytes);
    if (fault === 'capture-capacity') throw Object.assign(new Error('injected capture ENOSPC'), { code: 'ENOSPC' });
    flush(temporary);
    fs.renameSync(temporary, target);
  }
  assert.equal(hash(fs.readFileSync(target)), digest, 'capture hash mismatch');
  flush(target);
  flush(folder);
  checkpoint('capture-bytes', fault);
  return digest;
}
function load(root) {
  const state = journal(root);
  assert.equal(state.version, 1);
  assert(['installed', 'deleted'].includes(state.outcome));
  assert(['held', 'retiring', 'retired'].includes(state.phase));
  assert(Number.isSafeInteger(state.grace) && state.grace > 0);
  assert(Number.isSafeInteger(state.changedAt) && state.changedAt >= 0);
  assert(state.captures.length > 0 && Array.isArray(state.pins));
  assert.equal(state.captures.at(-1).hash, state.observedHash);
  for (const capture of state.captures) assert.match(capture.hash, /^[a-f0-9]{64}$/);
  return state;
}
function install(root, now, grace) {
  // Receipt survives inode retirement: replay must never displace a newer working file.
  if (fs.existsSync(at(root, 'retirement.json'))) return load(root).outcome;
  assert(Number.isSafeInteger(now) && now >= 0 && Number.isSafeInteger(grace) && grace > 0);
  const result = spawnSync(process.execPath, [installer, '--child', root], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  if (result.stdout.trim() !== 'installed') return result.stdout.trim();
  const { base } = JSON.parse(read(at(root, 'intent.json')));
  return retain(root, now, grace, Buffer.from(base), 'installed');
}
function retain(root, now, grace, base, outcome) {
  assert(['installed', 'deleted'].includes(outcome));
  assert(Number.isSafeInteger(now) && now >= 0 && Number.isSafeInteger(grace) && grace > 0);
  if (fs.existsSync(at(root, 'retirement.json'))) {
    const state = load(root);
    assert.equal(state.outcome, outcome);
    assert.equal(state.baseHash, hash(base));
    return outcome;
  }
  fs.mkdirSync(at(root, 'captures'), { recursive: true });
  const baseHash = store(root, base);
  save(root, { version: 1, outcome, phase: 'held', grace, changedAt: now,
    identity: identity(fs.statSync(at(root, 'held'), { bigint: true })), baseHash, observedHash: baseHash,
    pins: [], captures: [{ id: 'capture-0', hash: baseHash, kind: 'baseline' }] });
  return outcome;
}
function observe(root, expected, hook) {
  const file = at(root, 'held');
  const fd = fs.openSync(file, 'r');
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    assert.deepEqual(identity(before), expected, 'retained identity changed');
    const bytes = fs.readFileSync(fd);
    hook?.();
    const after = fs.fstatSync(fd, { bigint: true });
    assert.deepEqual(identity(fs.statSync(file, { bigint: true })), expected, 'retained path changed');
    if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) return null;
    return bytes;
  } finally { fs.closeSync(fd); }
}
function sweep(root, now, fault, hooks = {}) {
  assert(Number.isSafeInteger(now) && now >= 0);
  if (!fs.existsSync(at(root, 'retirement.json'))) return 'blocked-no-completion';
  const state = load(root);
  const held = at(root, 'held');
  if (!fs.existsSync(held)) {
    if (state.phase === 'held') return 'blocked-missing-original';
    state.phase = 'retired';
    save(root, state);
    return 'retired';
  }
  assert.notEqual(state.phase, 'retired', 'unexpected original after retirement');
  for (const capture of state.captures) {
    assert.equal(hash(fs.readFileSync(at(root, `captures/${capture.hash}`))), capture.hash, 'capture hash mismatch');
  }
  if (now < state.changedAt) return 'blocked-clock-rollback';
  const bytes = observe(root, state.identity, hooks.duringRead);
  if (bytes === null) return 'retry-changing';
  const digest = hash(bytes);
  if (digest !== state.observedHash) {
    store(root, bytes, fault);
    state.captures.push({ id: `capture-${state.captures.length}`, hash: digest, baseHash: state.baseHash, kind: 'pending' });
    state.observedHash = digest;
    state.changedAt = now;
    state.phase = 'held';
    save(root, state, fault);
    checkpoint('capture-recorded', fault);
    return 'captured';
  }
  if (state.pins.length > 0) return 'pinned-recovery';
  if (now - state.changedAt < state.grace) return 'waiting';
  state.phase = 'retiring';
  save(root, state, fault);
  checkpoint('retirement-intent', fault);
  hooks.beforeFinalRead?.();
  const finalBytes = observe(root, state.identity);
  if (finalBytes === null || hash(finalBytes) !== digest) return 'retry-changing';
  hooks.afterFinalRead?.(); // Deliberate evidence of the accepted last-read/unlink race.
  fs.unlinkSync(held);
  flush(root);
  checkpoint('unlinked', fault);
  state.phase = 'retired';
  save(root, state);
  checkpoint('retired', fault);
  // ponytail: retain all immutable captures here; resolved-candidate/history GC is a separate protocol.
  return 'retired';
}

export { install, retain, sweep };

const main = process.argv[1] && path.resolve(process.argv[1]) === script;
if (main && process.argv[2] === '--worker') {
  const [action, root, clock, fault] = process.argv.slice(3);
  assert(path.basename(path.dirname(root)).startsWith('os-sync-PROTOTYPE-retirement-'));
  console.log(action === 'install' ? install(root, Number(clock), 10) : sweep(root, Number(clock), fault));
} else if (main) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'os-sync-PROTOTYPE-retirement-'));
  const pass = (name) => console.log(`PASS ${name}`);
  const make = (name, completed = true) => {
    const dir = at(root, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(at(dir, 'note.md'), 'base');
    fs.writeFileSync(at(dir, 'incoming'), 'hub!');
    if (completed) assert.equal(install(dir, 0, 10), 'installed');
    return dir;
  };
  const child = (dir, now, fault, action = 'sweep') => spawnSync(process.execPath,
    [script, '--worker', action, dir, String(now), ...(fault ? [fault] : [])], { encoding: 'utf8' });
  const restart = (dir, now) => { const r = child(dir, now); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const content = (dir, capture) => read(at(dir, `captures/${capture.hash}`));
  console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(), grace: '10 injected clock units; NOT a production duration' }));
  try {
    {
      const dir = make('expiry');
      for (const time of [0, 5, 9]) assert.equal(sweep(dir, time), 'waiting');
      assert.equal(sweep(dir, 10), 'retired');
      assert(!fs.existsSync(at(dir, 'held')));
      assert.equal(read(at(dir, 'note.md')), 'hub!');
      assert.equal(restart(dir, 100), 'retired');
      pass('unchanged originals expire at the configured boundary; repeated scans do not postpone cleanup');
    }
    {
      const dir = make('late-captures');
      const fd = fs.openSync(at(dir, 'held'), 'r+');
      try {
        fs.writeSync(fd, 'edit', 0, 'utf8');
        fs.fsyncSync(fd);
        assert.equal(sweep(dir, 3), 'captured');
        const first = journal(dir).captures[1];
        const state = journal(dir);
        state.captures[1].kind = 'conflict'; // Simulated hub outcome; no actual hub protocol in this probe.
        save(dir, state);
        fs.writeSync(fd, 'late', 0, 'utf8');
        fs.fsyncSync(fd);
        assert.equal(restart(dir, 9), 'captured');
        const frozen = journal(dir).captures;
        assert.equal(content(dir, first), 'edit');
        assert.equal(content(dir, frozen[2]), 'late');
        assert.equal(sweep(dir, 18), 'waiting');
        assert.equal(sweep(dir, 19), 'retired');
        assert.equal(restart(dir, 1000), 'retired');
        assert.deepEqual(journal(dir).captures, frozen);
        assert.deepEqual(frozen.map((c) => content(dir, c)), ['base', 'edit', 'late']);
        assert.deepEqual(frozen.map((c) => c.kind), ['baseline', 'conflict', 'pending']);
        pass('late observed writes get distinct frozen candidates and reset grace; pending/conflict snapshots survive original retirement');
      } finally { fs.closeSync(fd); }
    }
    {
      const dir = make('active-recovery');
      const state = journal(dir);
      state.pins.push('active-recovery');
      save(dir, state);
      assert.equal(restart(dir, 1000), 'pinned-recovery');
      assert(fs.existsSync(at(dir, 'held')));
      state.pins = [];
      save(dir, state);
      assert.equal(sweep(dir, 1000), 'retired');
      pass('active recovery pins override age; explicit release restores ordinary eligibility');
    }
    for (const fault of ['capture-bytes', 'capture-recorded', 'retirement-intent', 'unlinked', 'retired']) {
      const dir = make(`crash-${fault}`);
      if (fault.startsWith('capture-')) fs.writeFileSync(at(dir, 'held'), 'edit');
      assert.equal(child(dir, 10, fault).signal, 'SIGKILL');
      assert(['captured', 'waiting', 'retired'].includes(restart(dir, 10)));
      if (fault.startsWith('capture-')) {
        assert.equal(journal(dir).captures.length, 2);
        assert.equal(content(dir, journal(dir).captures[1]), 'edit');
        assert.equal(sweep(dir, 20), 'retired');
      } else assert.equal(journal(dir).phase, 'retired');
      assert.equal(read(at(dir, 'note.md')), 'hub!');
      pass(`${fault}: SIGKILL/restart retains captures and recovers one retirement`);
    }
    {
      const dir = make('changed-after-intent');
      assert.equal(child(dir, 10, 'retirement-intent').signal, 'SIGKILL');
      fs.writeFileSync(at(dir, 'held'), 'edit');
      assert.equal(restart(dir, 11), 'captured');
      assert(fs.existsSync(at(dir, 'held')));
      assert.equal(sweep(dir, 20), 'waiting');
      assert.equal(sweep(dir, 21), 'retired');
      pass('recovery rechecks a surviving original; a retirement intent is not permission to discard newer observed bytes');
    }
    for (const fault of ['capture-capacity', 'journal-capacity']) {
      const dir = make(fault);
      fs.writeFileSync(at(dir, 'held'), 'edit');
      const before = journal(dir);
      const failed = child(dir, 10, fault);
      assert.notEqual(failed.status, 0);
      assert.match(failed.stderr, /ENOSPC/);
      assert.deepEqual(journal(dir), before);
      assert.equal(read(at(dir, 'held')), 'edit');
      assert.equal(restart(dir, 10), 'captured');
      pass(`${fault}: injected failure preserves original and previous durable ledger for retry`);
    }
    {
      const dir = make('corrupt-candidate');
      fs.writeFileSync(at(dir, 'held'), 'edit');
      assert.equal(sweep(dir, 1), 'captured');
      fs.writeFileSync(at(dir, `captures/${journal(dir).observedHash}`), 'bad!');
      const failed = child(dir, 11);
      assert.notEqual(failed.status, 0);
      assert.match(failed.stderr, /capture hash mismatch/);
      assert.equal(read(at(dir, 'held')), 'edit');
      pass('corrupt recorded candidate blocks retirement rather than discarding the surviving original');
    }
    {
      const dir = make('incomplete', false);
      assert.equal(spawnSync(process.execPath, [installer, '--child', dir, 'displaced']).signal, 'SIGKILL');
      assert.equal(sweep(dir, 100), 'blocked-no-completion');
      assert.equal(read(at(dir, 'held')), 'base');
      assert.equal(install(dir, 100, 10), 'installed');
      assert.equal(sweep(dir, 109), 'waiting');
      fs.unlinkSync(at(dir, 'held'));
      assert.equal(sweep(dir, 110), 'blocked-missing-original');
      pass('incomplete installation or unexpectedly missing original cannot be inferred completed by age');
    }
    {
      const dir = make('occupied', false);
      assert.equal(spawnSync(process.execPath, [installer, '--child', dir, 'displaced']).signal, 'SIGKILL');
      fs.writeFileSync(at(dir, 'note.md'), 'edit');
      assert.equal(install(dir, 100, 10), 'occupied');
      assert.equal(sweep(dir, 1000), 'blocked-no-completion');
      assert.equal(read(at(dir, 'note.md')), 'edit');
      assert.equal(read(at(dir, 'held')), 'base');
      pass('occupied publication remains incomplete; cleanup does not erase its retained original');
    }
    {
      const dir = make('clock');
      fs.writeFileSync(at(dir, 'held'), 'edit');
      assert.equal(sweep(dir, 5), 'captured');
      assert.equal(sweep(dir, 4), 'blocked-clock-rollback');
      assert.throws(() => sweep(dir, Number.NaN));
      assert(fs.existsSync(at(dir, 'held')));
      pass('invalid clock or time before last recorded content change cannot authorize retirement');
    }
    {
      const dir = make('rechecks');
      assert.equal(sweep(dir, 10, null, { duringRead: () => fs.appendFileSync(at(dir, 'held'), '!') }), 'retry-changing');
      assert.equal(sweep(dir, 10), 'captured');
      assert.equal(sweep(dir, 20, null, { beforeFinalRead: () => fs.writeFileSync(at(dir, 'held'), 'edit') }), 'retry-changing');
      assert.equal(restart(dir, 21), 'captured');
      assert.equal(content(dir, journal(dir).captures.at(-1)), 'edit');
      pass('changes during capture or before the final read defer unlink and are captured on retry');
    }
    {
      const dir = make('receipt');
      assert.equal(sweep(dir, 10), 'retired');
      fs.writeFileSync(at(dir, 'note.md'), 'base');
      const repeated = child(dir, 100, null, 'install');
      assert.equal(repeated.status, 0, repeated.stderr);
      assert.equal(repeated.stdout.trim(), 'installed');
      assert.equal(read(at(dir, 'note.md')), 'base');
      assert(!fs.existsSync(at(dir, 'held')));
      fs.unlinkSync(at(dir, `captures/${journal(dir).baseHash}`)); // Simulated historical-byte expiry, not a GC implementation.
      const afterExpiry = child(dir, 100, null, 'install');
      assert.equal(afterExpiry.status, 0, afterExpiry.stderr);
      assert.equal(afterExpiry.stdout.trim(), 'installed');
      assert.equal(read(at(dir, 'note.md')), 'base');
      pass('completion receipt outlives retired inode and expired history bytes; retry does not reinstall over a newer working save');
    }
    for (const when of ['after-final-read', 'after-retirement']) {
      const dir = make(`limit-${when}`);
      const fd = fs.openSync(at(dir, 'held'), 'r+');
      try {
        const writeLate = () => { fs.writeSync(fd, 'lost', 0, 'utf8'); fs.fsyncSync(fd); };
        assert.equal(sweep(dir, 10, null, when === 'after-final-read' ? { afterFinalRead: writeLate } : {}), 'retired');
        if (when === 'after-retirement') writeLate();
        const late = Buffer.alloc(4);
        fs.readSync(fd, late, 0, 4, 0);
        assert.equal(late.toString(), 'lost');
        assert.equal(fs.fstatSync(fd).nlink, 0);
        assert.equal(read(at(dir, 'note.md')), 'hub!');
        assert.deepEqual(journal(dir).captures.map((c) => content(dir, c)), ['base']);
        console.log(`LIMIT ${when}: completed descriptor write exists only in unlinked inode; closing its last handle loses it`);
      } finally { fs.closeSync(fd); }
    }
    {
      const dir = make('mapping');
      const mapped = spawnSync('python3', ['-c', `
import json, mmap, os, subprocess, sys
node, script, root = sys.argv[1:]
with open(os.path.join(root, 'held'), 'r+b') as file:
    mapping = mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_WRITE, trackfd=False)
with mapping:
    mapping[:] = b'edit'
    mapping.flush()
    def sweep(clock):
        return subprocess.check_output([node, script, '--worker', 'sweep', root, str(clock)], text=True).strip()
    assert sweep(1) == 'captured'
    assert sweep(11) == 'retired'
    with open(os.path.join(root, 'retirement.json')) as file:
        capture = json.load(file)['captures'][-1]
    with open(os.path.join(root, 'captures', capture['hash']), 'rb') as file:
        assert file.read() == b'edit'
    mapping[:] = b'late'
    mapping.flush()
    assert mapping[:] == b'late'
    assert not os.path.exists(os.path.join(root, 'held'))
`, process.execPath, script, dir], { encoding: 'utf8' });
      assert.equal(mapped.status, 0, mapped.error?.message ?? mapped.stderr);
      assert.deepEqual(journal(dir).captures.map((c) => content(dir, c)), ['base', 'edit']);
      pass('shared mmap write is captured before expiry and its immutable pending snapshot survives retirement');
      console.log('LIMIT mapping-after-retirement: later mapped bytes are not in the captured snapshot and disappear when the mapping closes');
    }
    console.log('PASS bounded retirement evidence only; injected clock, not an elapsed retention trial, history GC, multi-file or power-loss certification');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
