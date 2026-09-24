// Throwaway counterexamples, not a Sync implementation or crash-durability proof.
// Run: node prototypes/sync-safety/editor-races.ts
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'os-sync-PROTOTYPE-'));
const base = 'base';
const local = 'edit';
const remote = 'hub!';
const read = (file: string) => fs.readFileSync(file, 'utf8');

function fixture(name: string) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  const live = path.join(dir, 'note.md');
  const incoming = path.join(dir, 'incoming');
  const preserved = path.join(dir, 'preserved');
  fs.writeFileSync(live, base);
  fs.writeFileSync(incoming, remote);
  return { live, incoming, preserved };
}

console.log(JSON.stringify({ platform: process.platform, release: os.release(), node: process.version, root }));
try {
  // A deterministic interleaving reproduces the race without timing guesses.
  for (const save of ['in-place', 'atomic-replacement']) {
    const { live, incoming, preserved } = fixture(save);
    fs.copyFileSync(live, preserved);
    assert.equal(read(live), base); // Sync's last pre-install content check.
    if (save === 'in-place') {
      fs.writeFileSync(live, local);
    } else {
      const editorTemp = `${live}.editor`;
      fs.writeFileSync(editorTemp, local);
      fs.renameSync(editorTemp, live);
    }
    fs.renameSync(incoming, live);
    assert.equal(read(live), remote);
    assert.equal(read(preserved), base);
    console.log(`CONFIRMED LOSS: ${save} save between last check and replacement is absent from live and backup`);
  }

  {
    const { live, incoming, preserved } = fixture('retained-inode');
    const fd = fs.openSync(live, 'r+'); // Editor retains its original file descriptor.
    try {
      fs.renameSync(live, preserved);
      fs.linkSync(incoming, live); // Publish without overwriting an occupied destination.
      const archive = `${preserved}.snapshot`;
      fs.copyFileSync(preserved, archive);
      fs.writeSync(fd, local, 0, 'utf8'); // Can happen after any finite quiet interval.
      fs.fsyncSync(fd);
      assert.equal(read(live), remote);
      assert.equal(read(archive), base);
      assert.equal(read(preserved), local);
      console.log('PRESERVED WHILE RETAINED: late descriptor write reaches moved inode, not live file or copied snapshot');
      fs.unlinkSync(preserved); // Models retiring the inode after that snapshot.
      const bytes = Buffer.alloc(4);
      assert.equal(fs.readSync(fd, bytes, 0, 4, 0), 4);
      assert.equal(bytes.toString(), local);
      assert.equal(read(archive), base);
      assert.equal(read(live), remote);
      console.log('CONFIRMED RETIREMENT HAZARD: unlinking retained inode leaves edit only on editor descriptor; close loses it');
    } finally {
      fs.closeSync(fd);
    }
  }

  {
    const { live, incoming, preserved } = fixture('no-clobber');
    fs.renameSync(live, preserved);
    fs.writeFileSync(live, local); // Editor recreates the path before publication.
    assert.throws(() => fs.linkSync(incoming, live), { code: 'EEXIST' });
    assert.equal(read(live), local);
    assert.equal(read(preserved), base);
    assert.equal(read(incoming), remote);
    console.log('SAFE STOP FOR THIS INTERLEAVING: no-clobber publication preserves all three versions');
  }
  console.log('PASS: all counterexamples and bounded preservation checks reproduced');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
