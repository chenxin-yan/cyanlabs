// THROWAWAY: observe external moves; this is not an identity resolver or sync engine.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const self = fileURLToPath(import.meta.url);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function inventory(root) {
  const entries = {};
  function visit(relative) {
    const target = path.join(root, relative);
    const stat = fs.lstatSync(target, { bigint: true });
    assert(stat.isFile() || stat.isDirectory(), 'synthetic fixture contains only regular files/directories');
    entries[relative] = { kind: stat.isDirectory() ? 'directory' : 'file',
      physical: `${stat.dev}:${stat.ino}`, birth: String(stat.birthtimeNs),
      digest: stat.isFile() ? hash(fs.readFileSync(target)) : null };
    if (stat.isDirectory()) for (const name of fs.readdirSync(target).sort()) visit(path.join(relative, name));
  }
  visit('');
  return entries;
}
function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout;
}
if (process.argv[2] === '--scan') {
  console.log(JSON.stringify(inventory(process.argv[3])));
} else {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'os-sync-PROTOTYPE-move-observations-'));
  let groups = 0;
  const at = (name) => path.join(root, name);
  const put = (name, bytes) => fs.writeFileSync(at(name), bytes);
  // Each scanner exits before external changes: no watcher stream or retained descriptor bridges scans.
  const scan = () => JSON.parse(run(process.execPath, [self, '--scan', root]));
  const move = (from, to) => run('mv', [at(from), at(to)]);
  const sameObject = (before, after) => assert.equal(before.physical, after.physical);
  const newObject = (before, after) => assert.notEqual(before.physical, after.physical);
  const pass = (text) => { groups++; console.log(`OBSERVED ${text}`); };
  try {
    console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(),
      scope: 'quiescent synthetic snapshots with scanner downtime; no hub or reconciliation decisions' }));

    put('a.md', 'base');
    let before = scan();
    move('a.md', 'b.md');
    let after = scan();
    sameObject(before['a.md'], after['b.md']);
    assert.equal(before['a.md'].digest, after['b.md'].digest);
    assert(!after['a.md']);
    pass('ordinary same-filesystem mv retains physical identity across scanner processes');

    before = scan();
    move('b.md', 'c.md');
    put('c.md', 'edited in place');
    after = scan();
    sameObject(before['b.md'], after['c.md']);
    assert.notEqual(before['b.md'].digest, after['c.md'].digest);
    pass('move plus in-place edit retains physical identity even though content changes');

    put('twin-a.md', 'duplicate'); put('twin-b.md', 'duplicate');
    before = scan();
    move('twin-a.md', 'twin-c.md');
    after = scan();
    assert.equal(before['twin-a.md'].digest, before['twin-b.md'].digest);
    newObject(before['twin-a.md'], before['twin-b.md']);
    sameObject(before['twin-a.md'], after['twin-c.md']);
    sameObject(before['twin-b.md'], after['twin-b.md']);
    pass('duplicate bytes do not identify which file moved; physical observations distinguish this fixture');

    before = scan();
    move('c.md', 'C.md');
    after = scan();
    assert(!after['c.md']);
    sameObject(before['c.md'], after['C.md']);
    pass('case-only mv retains identity and scanned spelling');

    fs.mkdirSync(at('Project'));
    put('Project/note.md', 'base');
    before = scan();
    move('Project', 'Moved');
    put('Moved/.save-tmp', 'new saved bytes');
    fs.renameSync(at('Moved/.save-tmp'), at('Moved/note.md'));
    after = scan();
    sameObject(before.Project, after.Moved);
    newObject(before['Project/note.md'], after['Moved/note.md']);
    pass('folder move retains parent identity while replacement save changes child identity');

    put('save.md', 'base');
    before = scan();
    put('.save-tmp', 'edited');
    fs.renameSync(at('.save-tmp'), at('save.md'));
    move('save.md', 'saved-elsewhere.md');
    after = scan();
    assert(!after['save.md']);
    newObject(before['save.md'], after['saved-elsewhere.md']);
    assert.notEqual(before['save.md'].digest, after['saved-elsewhere.md'].digest);
    pass('replacement-save then move during downtime leaves neither old physical identity nor old bytes');

    put('copy-source.md', 'copy');
    before = scan();
    fs.copyFileSync(at('copy-source.md'), at('copy-destination.md'));
    fs.unlinkSync(at('copy-source.md'));
    after = scan();
    newObject(before['copy-source.md'], after['copy-destination.md']);
    assert.equal(before['copy-source.md'].digest, after['copy-destination.md'].digest);
    pass('copy/delete retains bytes but not physical identity; it is not demonstrated to be a rename');

    put('linked.md', 'shared inode');
    before = scan();
    fs.linkSync(at('linked.md'), at('alias.md'));
    after = scan();
    sameObject(before['linked.md'], after['linked.md']);
    sameObject(after['linked.md'], after['alias.md']);
    pass('two live hard-link paths share physical identity; a one-to-one matcher must not guess');

    console.log(`PASS ${groups} observation groups; automatic reconciliation remains unimplemented`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
