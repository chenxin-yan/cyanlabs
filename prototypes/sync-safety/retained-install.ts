// Throwaway, single-file replica installation probe, NOT production Sync.
// Run: node prototypes/sync-safety/retained-install.ts
// Only a private synthetic tree: no traversal, directory reconciliation, or GC proof.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
const base = 'base';
const remote = 'hub!';
const local = 'edit';
const read = (p: string) => fs.readFileSync(p, 'utf8');
const p = (root: string, name: string) => path.join(root, name);
function flush(file: string) {
  const fd = fs.openSync(file, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function sameFile(a: string, b: string) {
  const aa = fs.statSync(a, { bigint: true });
  const bb = fs.statSync(b, { bigint: true });
  return aa.dev === bb.dev && aa.ino === bb.ino;
}
function install(root: string, killAt?: string, live = p(root, 'note.md'), expected = { base, remote }) {
  const { base, remote } = expected;
  const incoming = p(root, 'incoming');
  const held = p(root, 'held');
  const intent = p(root, 'intent.json');
  const step = (name: string) => {
    if (killAt === name) process.kill(process.pid, 'SIGKILL');
  };
  if (!fs.existsSync(intent)) {
    assert.equal(read(incoming), remote);
    flush(incoming);
    fs.writeFileSync(intent, JSON.stringify({ base, remote, live }), { flag: 'wx' });
    flush(intent);
    flush(root);
  }
  // The same intent and retained inode survive process restart; no second displacement.
  assert.deepEqual(JSON.parse(read(intent)), { base, remote, live });
  step('prepared');
  if (!fs.existsSync(held)) {
    // Observed dirty paths are left alone. A later race must be preserved by displacement.
    if (read(live) !== base) return 'pending-local';
    fs.renameSync(live, held);
    flush(root);
    flush(path.dirname(live));
  }
  step('displaced');
  if (!fs.existsSync(live)) {
    try { fs.linkSync(incoming, live); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    flush(root);
    flush(path.dirname(live));
  }
  step('published');
  // Same inode is publication evidence here, not an inference from equal content.
  const outcome = sameFile(live, incoming) ? 'installed' : 'occupied';
  step('completed');
  // ponytail: retained inodes accumulate without bound; safe reclamation is unresolved.
  return outcome;
}

export { install };

const main = process.argv[1] && path.resolve(process.argv[1]) === script;
if (main && process.argv[2] === '--child') {
  console.log(install(process.argv[3], process.argv[4]));
} else if (main) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'os-sync-PROTOTYPE-held-'));
  const make = (name: string) => {
    const dir = p(root, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(p(dir, 'note.md'), base);
    fs.writeFileSync(p(dir, 'incoming'), remote);
    return dir;
  };
  const run = (dir: string, killAt?: string) => spawnSync(process.execPath,
    [script, '--child', dir, ...(killAt ? [killAt] : [])], { encoding: 'utf8' });
  console.log(JSON.stringify({ platform: process.platform, release: os.release(), node: process.version }));
  try {
    for (const stage of ['prepared', 'displaced', 'published', 'completed']) {
      const dir = make(stage);
      const fd = fs.openSync(p(dir, 'note.md'), 'r+');
      try {
        const killed = run(dir, stage);
        assert.equal(killed.signal, 'SIGKILL', killed.stderr);
        fs.writeSync(fd, local, 0, 'utf8');
        fs.fsyncSync(fd);
        const restarted = run(dir);
        assert.equal(restarted.status, 0, restarted.stderr);
        if (stage === 'prepared') {
          assert.equal(restarted.stdout.trim(), 'pending-local');
          assert.equal(read(p(dir, 'note.md')), local);
        } else {
          assert.equal(restarted.stdout.trim(), 'installed');
          assert.equal(read(p(dir, 'note.md')), remote);
          assert.equal(read(p(dir, 'held')), local);
          // Even after successful recovery, the editor may still write its old descriptor.
          fs.writeSync(fd, 'late', 0, 'utf8');
          fs.fsyncSync(fd);
          assert.equal(read(p(dir, 'held')), 'late');
          assert.equal(read(p(dir, 'note.md')), remote);
        }
        console.log(`PASS ${stage}: SIGKILL/restart preserves editor work, including late descriptor writes`);
      } finally { fs.closeSync(fd); }
    }
    {
      const dir = make('occupied-after-displacement');
      assert.equal(run(dir, 'displaced').signal, 'SIGKILL');
      fs.writeFileSync(p(dir, 'note.md'), local);
      const restarted = run(dir);
      assert.equal(restarted.status, 0, restarted.stderr);
      assert.equal(restarted.stdout.trim(), 'occupied');
      assert.equal(read(p(dir, 'note.md')), local);
      assert.equal(read(p(dir, 'held')), base);
      assert.equal(read(p(dir, 'incoming')), remote);
      console.log('PASS occupied destination: stop, preserve editor/base/incoming, do not replace');
    }
    console.log('PASS bounded installer checks; retained-inode reclamation and full protocol remain UNPROVEN');
  } finally {
    // All synthetic editor descriptors are closed before test-fixture cleanup.
    fs.rmSync(root, { recursive: true, force: true });
  }
}
