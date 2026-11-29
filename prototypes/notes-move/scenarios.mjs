// THROWAWAY scenario groups for issue 34. Usage: node scenarios.mjs <group> | --list
// Exit 0 and a final "PASS <group>" line only if every assertion in the group held.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { sql } from '../sync-safety/hub-commit.mjs';
import { applySQL, serving } from '../sync-safety/tree-feed.mjs';
import { paused, position } from '../sync-safety/notes-feed.mjs';
import * as sync from './sync-batch.mjs';
import { move, retarget, suggestions, describe, indexStep, indexStatus, setWorker, rebuild, linksOf, ATTEMPTS } from './notes-move.mjs';
import * as notes from './notes-move.mjs'; // dismiss and rebuild confirmation (Q65, Q66)
import { seed, atlas, folders, idAt, generation, receipts, published, coherent, dropSchemas } from './harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const probe = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/obsidian-probe/fixtures.json'), 'utf8'));
const experiment = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/obsidian-probe/experiment.json'), 'utf8'));
const groups = {};
const group = (name, fn) => { groups[name] = fn; };
let hub;
const ok = (message) => console.log(`  ok ${message}`);
const mv = (op, from, to, extra = {}, options = {}) => move(hub, { op, from, to, ...extra }, options);
const relocated = (files, from, to) => Object.fromEntries(Object.entries(files)
  .map(([p, b]) => [p === from ? to : p.startsWith(`${from}/`) ? to + p.slice(from.length) : p, b]));
// Whole-Atlas byte oracle: everything not named in `edits` must be byte-identical to `files`.
const expectAtlas = (files, edits = {}) => assert.deepEqual(atlas(hub), { ...files, ...edits });
const same = (a, b) => { try { assert.deepEqual(a, b); return true; } catch { return false; } };
const pick = (...prefixes) => Object.fromEntries(Object.entries(probe).filter(([p]) => prefixes.some((x) => p.startsWith(x))));
function child(action, input, fault = '') {
  const r = spawnSync(process.execPath, [path.join(here, 'notes-move.mjs'), '--worker', action, hub, JSON.stringify(input), fault],
    { encoding: 'utf8', timeout: 120000 });
  if (r.signal === 'SIGKILL') return { kind: 'unknown', op: input.op }; // no response reached the caller
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
function moved(o, repaired, reviewCount = 0) {
  assert.equal(o.kind, 'moved', describe(o));
  assert.equal(o.repaired, repaired, describe(o));
  assert.equal(o.review.length, reviewCount, describe(o));
}

// ---------- repair rule ----------

group('file-rename', () => {
  const files = {
    'Notes/Target.md': '# Target\n\n## Heading\n',
    'Notes/Source.md': '---\ntopics: ["[[Target]]"]\n---\n[[Target]] and [[Target#Heading|shown]]\n[md](Target.md)\n',
    'Other/Far.md': '[[Notes/Target]]\n[far](../Notes/Target.md#Heading)\n',
    'Other/Unrelated.md': '[[Far]] [[Missing]]\n' };
  seed(hub, files);
  const id = idAt('Notes/Target.md');
  const o = mv('m1', 'Notes/Target.md', 'Notes/Renamed.md');
  moved(o, 6);
  assert.equal(describe(o), "Moved Notes/Target.md → Notes/Renamed.md. All 6 affected links repaired (all links this prototype's parser recognises).");
  expectAtlas(relocated(files, 'Notes/Target.md', 'Notes/Renamed.md'), {
    'Notes/Source.md': '---\ntopics: ["[[Renamed]]"]\n---\n[[Renamed]] and [[Renamed#Heading|shown]]\n[md](Renamed.md)\n',
    'Other/Far.md': '[[Renamed]]\n[far](../Notes/Renamed.md#Heading)\n' });
  assert.equal(idAt('Notes/Renamed.md'), id, 'known identity kept');
  assert.equal(generation(), 2);
  assert.deepEqual(receipts(), ['m1']);
  ok('one Sync commit (generation 1 -> 2, one receipt) carries the move and all 6 rewrites; identity kept');
  assert.deepEqual(coherent(hub), { kind: 'ok', position: 2 });
  assert(linksOf('Other/Far.md').links.every((l) => l.result === 'Notes/Renamed.md'));
  ok('index reflects the whole commit; every repaired link resolves to the moved file');
});

group('file-move-across-folders', () => {
  const files = {
    'Moves/Source.md': '[[./Sibling]] [s](Sibling.md#Heading) [[Unique]] ![i](../Assets/image.svg)\n',
    'Moves/Sibling.md': '# Heading\n', 'Moves/Unique.md': 'moves\n', 'B/Unique.md': 'b\n',
    'B/Ref.md': '[[Moves/Source]] [r](../Moves/Source.md)\n', 'A/Keep.md': 'k\n', 'Assets/image.svg': '<svg/>\n' };
  seed(hub, files);
  const o = mv('m1', 'Moves/Source.md', 'A/MovedSource.md');
  expectAtlas(relocated(files, 'Moves/Source.md', 'A/MovedSource.md'), {
    'A/MovedSource.md': '[[../Moves/Sibling]] [s](../Moves/Sibling.md#Heading) [[Moves/Unique]] ![i](../Assets/image.svg)\n',
    'B/Ref.md': '[[MovedSource]] [r](../A/MovedSource.md)\n' });
  moved(o, 5);
  ok('relative wikilink stays relative; [[Unique]] (would switch to B/Unique) gets full path; inbound links repaired');
  ok('Q60: [s](Sibling.md) was a correct file-relative path, so it stays one after the source moves');
  assert.equal(generation(), 2);
});

// Q60: a Markdown destination that was a correct file-relative path (read strictly against the note's own folder,
// as ordinary Markdown tools do) must still be one afterwards. Vault-lookup shorthand keeps the ADR-0013 rule.
group('md-relative-source-move', () => {
  const files = { 'Moves/Source.md': '[s](Sibling.md#Heading) [d](./Sibling.md) ![i](img.svg) [u](Unique.md) [[Sibling]]\n',
    'Moves/Sibling.md': '# Heading\n', 'Moves/img.svg': '<svg/>\n', 'B/Unique.md': 'b\n' };
  seed(hub, files, ['A']);
  const o = mv('m1', 'Moves/Source.md', 'A/Source.md');
  expectAtlas(relocated(files, 'Moves/Source.md', 'A/Source.md'), {
    'A/Source.md': '[s](../Moves/Sibling.md#Heading) [d](../Moves/Sibling.md) ![i](../Moves/img.svg) [u](Unique.md) [[Sibling]]\n' });
  moved(o, 3);
  ok('only the source note moved: its file-relative Markdown link and image now name ../Moves/..., so plain Markdown still finds them');
  ok('[u](Unique.md) was vault-lookup shorthand (B/Unique.md is not next to the note): unchanged; [[Sibling]] wikilink unchanged');
});
group('md-relative-target-move', () => {
  const files = { 'A/Source.md': '[t](Sub/T.md) [w](./Sub/T.md) [[Sub/T]]\n', 'A/Sub/T.md': 't\n' };
  seed(hub, files, ['B/Sub']);
  const o = mv('m1', 'A/Sub/T.md', 'B/Sub/T.md');
  expectAtlas(relocated(files, 'A/Sub/T.md', 'B/Sub/T.md'), { 'A/Source.md': '[t](../B/Sub/T.md) [w](../B/Sub/T.md) [[Sub/T]]\n' });
  moved(o, 2);
  ok('[t](Sub/T.md) still resolved by suffix lookup, but no longer as a file path: rewritten to ../B/Sub/T.md; [[Sub/T]] wikilink unchanged');
});
group('md-relative-folder-move', () => {
  const files = { 'Root.md': '[d](Moves/Sub/N.md) [[Moves/Sub/N]]\n', 'Moves/Sub/N.md': '[s](Sib.md) [o](../../Root.md)\n', 'Moves/Sub/Sib.md': 's\n' };
  seed(hub, files, ['Archive']);
  const o = mv('m1', 'Moves', 'Archive/Moves');
  expectAtlas(relocated(files, 'Moves', 'Archive/Moves'), {
    'Root.md': '[d](Archive/Moves/Sub/N.md) [[Moves/Sub/N]]\n', 'Archive/Moves/Sub/N.md': '[s](Sib.md) [o](../../../Root.md)\n' });
  moved(o, 2);
  ok('folder move: [d](Moves/Sub/N.md) (still found by suffix lookup) rewritten to the new file path; links inside the folder untouched');
});
// Review B3 (q60b): Notes' lookup calls `Sub/../B.md` invalid (interior dot segments), but read strictly from the
// note's folder it names Proj/B.md, so Q60 applies to it like any file-relative destination.
group('md-relative-interior-dot', () => {
  const files = { 'Proj/A.md': '[c](Sub/../B.md) [k](B.md)\n', 'Proj/B.md': 'b\n' };
  seed(hub, files, ['Other']);
  let o = mv('m1', 'Proj/B.md', 'Proj/Goal.md');
  assert.equal(atlas(hub)['Proj/A.md'], '[c](Goal.md) [k](Goal.md)\n', 'target rename: an interior-dot file-relative destination must follow the move');
  moved(o, 2);
  ok('target rename: [c](Sub/../B.md) rewritten to Goal.md like the plain file-relative [k](B.md)');
  seed(hub, files, ['Other']);
  o = mv('m2', 'Proj/A.md', 'Other/A.md');
  assert.equal(atlas(hub)['Other/A.md'], '[c](../Proj/B.md) [k](../Proj/B.md)\n', 'source move: an interior-dot file-relative destination must stay a correct file path');
  moved(o, 2);
  ok('source move: [c](Sub/../B.md) rewritten to ../Proj/B.md; no "All" while it was left stale');
});
group('md-relative-dot-slash-capture', () => {
  const files = { 'Notes/Target.md': 't\n', 'Notes/S.md': '[y](./Target.md) [k](./Keep.md)\n', 'Notes/Keep.md': 'k\n' };
  seed(hub, files);
  const o = mv('m1', 'Notes/Target.md', 'Notes/Goal.md');
  assert.equal(sync.external(hub, 'device-create', [{ kind: 'create', path: 'Goal.md', body: 'root\n' }]).kind, 'accepted');
  indexStep(hub);
  assert.equal(linksOf('Notes/S.md').links[0].result, 'Notes/Goal.md', 'a later root Goal.md must not capture the repaired link');
  assert.equal(atlas(hub)['Notes/S.md'], '[y](./Goal.md) [k](./Keep.md)\n');
  moved(o, 1);
  ok('review c23: the author\'s ./ is kept, so a root Goal.md created later does not capture the link');
});

group('folder-move', () => {
  const files = {
    'Moves/Target.md': '# T\n',
    'Moves/Sub/Inside.md': '[[../Target]] [rel](../Target.md) [out](../../Assets/image.svg) [[Elsewhere/Ref]] [up](../../Elsewhere/Ref.md)\n',
    'Elsewhere/Ref.md': '[in](../Moves/Sub/Inside.md) [[Moves/Target]] [[Target]]\n',
    'Target.md': '# root\n', 'Assets/image.svg': '<svg/>\n' };
  seed(hub, files, ['Moves/Sub/Empty', 'Archive']);
  const ids = ['Moves', 'Moves/Sub', 'Moves/Sub/Empty', 'Moves/Target.md', 'Moves/Sub/Inside.md'].map(idAt);
  const o = mv('m1', 'Moves', 'Archive/Moves');
  moved(o, 3);
  expectAtlas(relocated(files, 'Moves', 'Archive/Moves'), {
    'Archive/Moves/Sub/Inside.md': '[[../Target]] [rel](../Target.md) [out](../../../Assets/image.svg) [[Elsewhere/Ref]] [up](../../../Elsewhere/Ref.md)\n',
    'Elsewhere/Ref.md': '[in](../Archive/Moves/Sub/Inside.md) [[Moves/Target]] [[Target]]\n' });
  assert.deepEqual(['Archive/Moves', 'Archive/Moves/Sub', 'Archive/Moves/Sub/Empty', 'Archive/Moves/Target.md', 'Archive/Moves/Sub/Inside.md'].map(idAt), ids);
  assert(folders().includes('Archive/Moves/Sub/Empty'));
  ok('links inside the moved folder staying inside are untouched; links crossing the boundary both ways are rewritten');
  ok('descendant identities (and the empty folder) move with the folder in one commit; [[Moves/Target]] still resolves by suffix');
  assert.equal(generation(), 2);
  coherent(hub);
});

group('case-and-unicode', () => {
  const files = {
    'Notes/Target.md': '# T\n', 'Notes/Source.md': '[[Target]] [x](Target.md) [[Notes/Target]] [[./Target]]\n',
    'Other/Ref.md': '[y](../Notes/Target.md)\n', 'A/Café.md': '# NFC name\n', 'Other/Uni.md': '[[../A/Cafe\u0301]] [[Café]] text\n' };
  seed(hub, files);
  const o = mv('m1', 'Notes/Target.md', 'Notes/target.md');
  moved(o, 0);
  assert.equal(describe(o), 'Moved Notes/Target.md → Notes/target.md. No links needed repair.');
  expectAtlas(relocated(files, 'Notes/Target.md', 'Notes/target.md'));
  ok('case-only rename: every link still resolves under the case-insensitive profile, so no bytes change');
  ok('LIMIT: spellings keep the old case; plain Markdown on a case-sensitive filesystem would not follow [y](../Notes/Target.md)');
  const after1 = atlas(hub);
  const o2 = mv('m2', 'A', 'Z');
  moved(o2, 1);
  expectAtlas(relocated(after1, 'A', 'Z'), { 'Other/Uni.md': '[[../Z/Café]] [[Café]] text\n' });
  ok('decomposed relative link to A/Café resolves by NFC; after folder move only its destination is rewritten (NFC spelling from the path)');
});

group('asset-move', () => {
  const files = {
    'Notes/Page.md': '![image](../Assets/image.svg) ![[Assets/image.svg|20]] [[image.svg]] [pdf](../Assets/file.xyz) ![[Assets/image.svg]]\n',
    'Assets/image.svg': '<svg/>\n', 'Assets/file.xyz': 'data\n' };
  seed(hub, files, ['Media']);
  moved(mv('m1', 'Assets/image.svg', 'Media/image.svg'), 3);
  expectAtlas(relocated(files, 'Assets/image.svg', 'Media/image.svg'), {
    'Notes/Page.md': '![image](../Media/image.svg) ![[image.svg|20]] [[image.svg]] [pdf](../Assets/file.xyz) ![[image.svg]]\n' });
  ok('image link, sized embed and plain embed repaired with extension kept; unaffected asset link untouched');
});

group('metadata-links', () => {
  const meta = '---\r\ntopics: ["[[Target]]", "[[Other]]"]   # inline list\r\nparents:\r\n  - "[[Target]]"\r\n  - \'[[Target|Alias]]\'\r\nunknown_prop: keep me\r\nsource: \'[[Target]]\'\r\n---\r\nBody [[Target]]\r\n';
  const files = { 'Notes/Target.md': '# T\n', 'Notes/Other.md': '# O\n', 'Notes/Meta.md': meta };
  seed(hub, files);
  const o = mv('m1', 'Notes/Target.md', 'Notes/Renamed.md');
  expectAtlas(relocated(files, 'Notes/Target.md', 'Notes/Renamed.md'), { 'Notes/Meta.md': meta.replaceAll('[[Target', '[[Renamed') });
  moved(o, 5);
  ok('quoted metadata links in inline and block lists, single and double quotes, with alias: destination bytes only');
  ok('CRLF, comment, unknown property and inline-list YAML formatting are byte-identical');
});

group('fragments-and-labels', () => {
  const links = '# Local\n[[Target#Parent#Child|label]] [[Target#Repeat]] [[Target#Other#Child]] [[Target#Repeat-1]]\n'
    + '[m](Target.md#Hello,%20World!) [a](<Target.md#Hello, World!>) [t](Target.md "title")\n'
    + '![[Target#Hello, World!]] [[Target|Alias label]] [[#Local]] [s](#Local)\n';
  const files = { 'Notes/Target.md': '# Title\n\n## Hello, World!\n\n## Repeat\n\n## Parent\n\n### Child\n\n## Other\n\n### Child\n\n## Repeat\n', 'Notes/Links.md': links };
  seed(hub, files);
  moved(mv('m1', 'Notes/Target.md', 'Notes/Goal.md'), 9);
  expectAtlas(relocated(files, 'Notes/Target.md', 'Notes/Goal.md'), { 'Notes/Links.md': links.replaceAll('Target', 'Goal') });
  ok('chained/repeated/unresolved heading fragments, encoded and angle-bracket Markdown, titles, embeds and labels kept byte-for-byte');
  ok('same-note fragments [[#Local]] and [s](#Local) are untouched');
});

group('bystander-switch', () => {
  const files = { 'A/Unique.md': 'a\n', 'X/Source.md': '[[Unique]]\n', 'Elsewhere/Thing.md': 'thing\n',
    'Beta/Tie.md': 'beta\n', 'Gamma/Other.md': 'other\n', 'RootSource.md': '[[Tie]]\n',
    'A/Target.md': 't\n', 'A/Source.md': '[[Target]]\n', 'Misc/Target.md': 'misc\n' };
  seed(hub, files, ['Zeta']);
  let now = files;
  const o = mv('m1', 'Elsewhere/Thing.md', 'X/Unique.md');
  expectAtlas(now = relocated(now, 'Elsewhere/Thing.md', 'X/Unique.md'), { 'X/Source.md': '[[A/Unique]]\n' });
  moved(o, 1);
  ok('a file moved INTO the source folder would capture [[Unique]] (source-folder preference): rewritten to [[A/Unique]]');
  now = atlas(hub);
  moved(mv('m2', 'Gamma/Other.md', 'Zeta/Tie.md'), 1);
  expectAtlas(now = relocated(now, 'Gamma/Other.md', 'Zeta/Tie.md'), { 'RootSource.md': '[[Beta/Tie]]\n' });
  ok('a move that would make [[Tie]] ambiguous (Beta/Tie vs Zeta/Tie) pins the original target');
  now = atlas(hub);
  moved(mv('m3', 'Misc/Target.md', 'Target.md'), 1);
  expectAtlas(relocated(now, 'Misc/Target.md', 'Target.md'), { 'A/Source.md': '[[A/Target]]\n' });
  ok('a new Atlas-root exact match would supersede contextual [[Target]]: rewritten to [[A/Target]]');
});

group('broken-and-ambiguous-untouched', () => {
  const source = '[[./Target]] [[Missing]] [[Space%20Note]] [[AliasOnly]] [[Sub/../Target]] [[Tie]] [[Topics/FutureTopic]]\n';
  const files = { 'A/Target.md': 't\n', 'B/Source.md': source, 'A/Space Note.md': 's\n',
    'A/Unique.md': '---\naliases: [AliasOnly]\n---\n', 'Beta/Tie.md': 'b\n', 'Zeta/Tie.md': 'z\n', 'Drafts/Idea.md': '# idea\n' };
  seed(hub, files, ['Archive', 'C', 'Topics']);
  for (const [op, from, to] of [['m1', 'Zeta/Tie.md', 'Archive/Tie.md'], ['m2', 'A/Target.md', 'C/Target.md'], ['m3', 'Drafts/Idea.md', 'Topics/FutureTopic.md']]) {
    moved(mv(op, from, to), 0);
    assert.equal(atlas(hub)['B/Source.md'], source);
  }
  const results = linksOf('B/Source.md').links.map((l) => l.result);
  assert.deepEqual(results, ['missing', 'missing', 'missing', 'missing', 'invalid', 'Beta/Tie.md', 'Topics/FutureTopic.md']);
  ok('strict ./ (no fallback), missing, literal %20 wikilink, alias-only, dot-segment and ambiguous links are never rewritten');
  ok('a prospective link that starts resolving after a move, and an ambiguity that a move resolves, keep their bytes');
});

group('byte-preservation', () => {
  const bytes = 'crlf [[Target]]\r\nlf [t](Target.md)\nmixed `[[Target]]` code span and ``[[Target]] `x` `` double\r\n'
    + '```\n[[Target]] in fence\n```\n~~~md\n[t](Target.md) in tilde fence\n~~~\n'
    + 'three [[Target]] [x](Target.md) ![[Target]] on one line\tTarget\r\nTargets [[Targets]] prose Target\r\nlast [[Target|label]]';
  const files = { 'Notes/Target.md': '# T\n', 'Notes/Targets.md': 'decoy\n', 'Notes/Bytes.md': bytes };
  seed(hub, files);
  const o = mv('m1', 'Notes/Target.md', 'Notes/Goal.md');
  const expected = 'crlf [[Goal]]\r\nlf [t](Goal.md)\nmixed `[[Target]]` code span and ``[[Target]] `x` `` double\r\n'
    + '```\n[[Target]] in fence\n```\n~~~md\n[t](Target.md) in tilde fence\n~~~\n'
    + 'three [[Goal]] [x](Goal.md) ![[Goal]] on one line\tTarget\r\nTargets [[Targets]] prose Target\r\nlast [[Goal|label]]';
  expectAtlas(relocated(files, 'Notes/Target.md', 'Notes/Goal.md'), { 'Notes/Bytes.md': expected });
  assert.deepEqual(Buffer.from(atlas(hub)['Notes/Bytes.md']), Buffer.from(expected));
  moved(o, 6);
  ok('CRLF, mixed newlines, no trailing newline, tabs and prose kept; code spans and fenced blocks untouched');
  ok('three links on one line all rewritten; [[Targets]] decoy untouched');
});

group('unrepairable-listed', () => {
  const files = { 'Notes/Target.md': '# T\n\npara ^block-id\n',
    'Notes/Blocks.md': '[[Target#^block-id]] ![[Target#^block-id]] [b](Target.md#^block-id) [[Target]]\n',
    'Notes/BadYaml.md': '---\ntopics: ["[[Target]]"\nbad line without colon\n---\nbody [[Target]]\n',
    'Notes/Conflicted.md': '[[Target]] conflicted\n', 'Notes/BatchConflicted.md': '[[Target]] batch conflicted\n' };
  seed(hub, files);
  assert.equal(sync.save(hub, 'replica-stale-edit', idAt('Notes/Conflicted.md'), 0, 'stale replica bytes\n').kind, 'conflict');
  assert.equal(sync.external(hub, 'replica-stale-batch', [{ kind: 'edit', path: 'Notes/BatchConflicted.md', body: 'stale batch bytes\n', expected: 0 }]).kind, 'conflict');
  const o = mv('m1', 'Notes/Target.md', 'Notes/Goal.md');
  assert.equal(atlas(hub)['Notes/BatchConflicted.md'], files['Notes/BatchConflicted.md'], 'a note with a batch conflict must not be rewritten');
  moved(o, 2, 6);
  const listed = (list) => list.map((r) => r.join(' | ')).sort();
  assert.deepEqual(listed(o.review.map((r) => [r.note, r.link, r.reason])), listed([
    ['Notes/Blocks.md', '[[Target#^block-id]]', 'block-reference-unsupported'],
    ['Notes/Blocks.md', '![[Target#^block-id]]', 'block-reference-unsupported'],
    ['Notes/Blocks.md', '[b](Target.md#^block-id)', 'block-reference-unsupported'],
    ['Notes/BadYaml.md', '[[Target]]', 'unparseable-frontmatter'],
    ['Notes/Conflicted.md', '[[Target]]', 'unresolved-sync-conflict'],
    ['Notes/BatchConflicted.md', '[[Target]]', 'unresolved-sync-conflict']]));
  expectAtlas(relocated(files, 'Notes/Target.md', 'Notes/Goal.md'), {
    'Notes/Blocks.md': '[[Target#^block-id]] ![[Target#^block-id]] [b](Target.md#^block-id) [[Goal]]\n',
    'Notes/BadYaml.md': '---\ntopics: ["[[Target]]"\nbad line without colon\n---\nbody [[Goal]]\n' });
  const text = describe(o);
  assert.match(text, /^Moved Notes\/Target\.md → Notes\/Goal\.md\. 2 links repaired; 6 need review:/);
  assert.doesNotMatch(text, /All/);
  console.log(text.split('\n').map((l) => `    ${l}`).join('\n'));
  ok('block links/embeds, unparseable-frontmatter metadata link and conflicted notes (single edit and replica batch) are listed, not rewritten; the move still happens');
  ok('body link of the malformed-YAML note and plain link beside block links are repaired; "All" is never claimed');
});

group('obsidian-managed-moves', () => {
  const files = { ...pick('Moves/', 'Assets/', 'A/', 'B/'), 'Target.md': '# Root target\n' };
  seed(hub, files, ['MovedFolder']);
  const stage = (from) => experiment.find((s) => s.stage === 'managed-move' && s.from === from);
  let o = mv('s22', 'Moves/Target.md', 'Moves/Renamed.md');
  moved(o, 5, 1);
  const source22 = '---\ntopics: ["[[Renamed]]"]\n---\n\n[[Renamed]]\n[[Renamed#Heading|display]]\n![[Moves/Target#^block]]\n[markdown](Target.md#Heading)\n![image](../Assets/image.svg)\n![[Assets/image.svg|20]]\n[[Assets/file.xyz]]\n';
  const inside22 = '[[../Renamed]]\n[relative](../Renamed.md)\n[[A/Unique]]\n';
  assert.equal(atlas(hub)['Moves/Source.md'], source22);
  assert.equal(atlas(hub)['Moves/Sub/Inside.md'], inside22);
  assert.equal(stage('Moves/Target.md').before['Moves/Source.md'], files['Moves/Source.md']);
  assert.match(stage('Moves/Target.md').after['Moves/Source.md'], /^---\ntopics:\n {2}- "\[\[Renamed\]\]"/);
  assert.equal(stage('Moves/Target.md').after['Moves/Sub/Inside.md'], '[[Renamed]]\n[relative](Renamed.md)\n[[A/Unique]]\n');
  ok('stage target rename: Notes keeps the inline YAML list (Obsidian rewrote it as a block list)');
  ok('Notes keeps [relative](../Renamed.md) portable and [[../Renamed]] relative (Obsidian: Renamed.md / [[Renamed]]); block embed listed, not rewritten');
  o = mv('s23', 'Moves/Source.md', 'A/MovedSource.md');
  moved(o, 0);
  assert.equal(atlas(hub)['A/MovedSource.md'], source22);
  assert.equal(stage('Moves/Source.md').after['A/MovedSource.md'], stage('Moves/Source.md').before['Moves/Source.md']);
  ok('stage source move: nothing to repair in Notes or Obsidian');
  moved(mv('s24', 'Moves', 'MovedFolder/Moves'), 0);
  assert.equal(atlas(hub)['MovedFolder/Moves/Sub/Inside.md'], inside22);
  ok('stage folder move: links inside the folder keep resolving; nothing rewritten (Obsidian also unchanged)');
  moved(mv('s25', 'Assets/image.svg', 'Assets/renamed.svg'), 4);
  const moved25 = source22.replace('![image](../Assets/image.svg)', '![image](../Assets/renamed.svg)').replace('![[Assets/image.svg|20]]', '![[renamed.svg|20]]');
  assert.equal(atlas(hub)['A/MovedSource.md'], moved25);
  assert.match(stage('Assets/image.svg').after['A/MovedSource.md'], /!\[image\]\(renamed\.svg\)/);
  assert.match(atlas(hub)['A/Source.md'], /\[\[renamed\.svg\]\]\n\n\[\[renamed\.svg\]\]/);
  ok('stage asset rename: ![image](../Assets/renamed.svg) stays file-relative (Obsidian: renamed.svg, not portable); embed matches Obsidian');
  moved(mv('s26', 'Assets/file.xyz', 'Assets/renamed.xyz'), 2);
  assert.equal(atlas(hub)['A/MovedSource.md'], moved25.replace('[[Assets/file.xyz]]', '[[renamed.xyz]]'));
  assert.equal(stage('Assets/file.xyz').after['A/MovedSource.md'].split('\n').at(-2), '[[renamed.xyz]]');
  ok('stage unsupported-format asset rename: same spelling as Obsidian');
  const before27 = atlas(hub);
  moved(mv('s27', 'MovedFolder/Moves/Renamed.md', 'MovedFolder/Moves/renamed.md'), 0);
  expectAtlas(relocated(before27, 'MovedFolder/Moves/Renamed.md', 'MovedFolder/Moves/renamed.md'));
  assert.match(stage('MovedFolder/Renamed.md').after['A/MovedSource.md'], /\[\[renamed\]\]/);
  ok('stage case-only rename: Notes changes no bytes (links resolve case-insensitively); Obsidian lowercased spellings');
});

group('adr-fixture-table', () => {
  const row = (files, dirs, ops, edits, message) => {
    seed(hub, files, dirs);
    let now = files;
    for (const [from, to] of ops) { assert.equal(mv(`m-${from}`, from, to).kind, 'moved'); now = relocated(now, from, to); }
    expectAtlas(now, edits);
    ok(message);
  };
  row({ 'Target.md': 'r\n', 'A/Target.md': 'a\n', 'A/Source.md': '[[Target]] [[./Target]]\n' }, ['C'], [['A/Target.md', 'C/Target.md']],
    { 'A/Source.md': '[[Target]] [[../C/Target]]\n' }, '[[Target]] (root) vs [[./Target]] (A): only the relative one follows the move, staying relative');
  row({ 'A/Target.md': 'a\n', 'B/Source.md': '[[./Target]]\n' }, ['D'], [['A/Target.md', 'D/Target.md']], {},
    'strict [[./Target]] from B is missing before and after: untouched, no fallback');
  row({ 'A/Unique.md': 'a\n', 'B/Unique.md': 'b\n', 'B/Source.md': '[[Unique]]\n', 'RootSource.md': '[[A/Unique]]\n' }, ['C'],
    [['B/Unique.md', 'C/Unique.md']], { 'B/Source.md': '[[C/Unique]]\n' }, '[[Unique]] from B resolved to B; moving B/Unique away would make it ambiguous: full path generated');
  row({ 'Beta/Tie.md': 'b\n', 'Zeta/Tie.md': 'z\n', 'B/Source.md': '[[Tie]]\n', 'RootSource.md': '[[Tie]]\n' }, ['Yeta'],
    [['Zeta/Tie.md', 'Yeta/Tie.md']], {}, '[[Tie]] ambiguous before and after (B is not Beta): untouched');
  row({ 'Deep/One/Leaf.md': '1\n', 'Deep/Two/Leaf.md': '2\n', 'S.md': '[[One/Leaf]]\n' }, [], [['Deep/One', 'Deep/Uno']],
    { 'S.md': '[[Deep/Uno/Leaf]]\n' }, 'handwritten unique suffix [[One/Leaf]]: after folder rename the generated link is the full path [[Deep/Uno/Leaf]]');
  row({ 'A/MixedCase.md': 'm\n', 'A/Source.md': '[[mixedcase]] [[a/MixedCase]]\n' }, [], [['A/MixedCase.md', 'A/Mixed.md']],
    { 'A/Source.md': '[[Mixed]] [[Mixed]]\n' }, 'case-variant spellings resolve by normalized comparison and are repaired');
  row({ 'A/Space Note.md': 's\n', 'B/Ref.md': '[label](../A/Space%20Note.md) [[Space%20Note]]\n' }, [], [['A', 'Z']],
    { 'B/Ref.md': '[label](../Z/Space%20Note.md) [[Space%20Note]]\n' }, 'decoded Markdown target repaired with encoding; literal %20 wikilink stays missing and untouched');
  row({ 'A/Unique.md': '---\naliases: [AliasOnly, Collision]\n---\n', 'B/Collision.md': 'c\n', 'S.md': '[[AliasOnly]] [[Collision]]\n' }, ['C'],
    [['B/Collision.md', 'C/Collision.md']], {}, 'alias-only link stays missing; [[Collision]] is the actual file and still resolves after its move');
  row({ 'Topics/Seed.md': 's\n', 'S.md': '[[Topics/Future Topic]] [[Topics/FutureTopic]]\n' }, [], [['Topics/Seed.md', 'Topics/FutureTopic.md']], {},
    'prospective targets: no file created on write; a move that creates the target leaves the authored text alone');
});

// ---------- parser limits (Q62): today's behaviour per parser-acceptance.json row, and that it is not the required result ----------

const acceptance = JSON.parse(fs.readFileSync(path.join(here, 'parser-acceptance.json'), 'utf8')).rows;
function parserLimit(kind) {
  const rows = acceptance.filter((r) => r.kind === kind);
  assert(rows.length > 0);
  for (const r of rows) {
    seed(hub, r.files, r.dirs);
    const o = mv('m1', r.move.from, r.move.to);
    assert.equal(o.kind, 'moved', describe(o));
    const observed = { text: atlas(hub)[r.note], repaired: o.repaired, review: o.review.map((x) => x.reason) };
    assert.deepEqual(observed, r.prototype, `${r.id}: prototype behaviour changed; update parser-acceptance.json`);
    assert.notDeepEqual(observed, r.required, `${r.id}: the prototype now meets the required result; this is no longer a limit`);
    console.log(`  LIMIT ${r.id} (${r.limit}): prototype ${JSON.stringify(observed.text)} repaired=${observed.repaired} review=[${observed.review}]`);
    console.log(`        required ${JSON.stringify(r.required.text)} repaired=${r.required.repaired} review=[]`);
  }
  ok(`${rows.length} ${kind} rows: the prototype's behaviour is as recorded and differs from what a production parser must produce`);
}
group('limit-parser-missed', () => parserLimit('missed'));
group('limit-parser-not-a-link', () => parserLimit('not-a-link'));
group('limit-yaml-unparseable', () => parserLimit('valid-yaml-unparseable'));

// ---------- concurrency between plan and submit ----------

const raceFiles = { 'Notes/Target.md': '# T\n[[./Source]]\n', 'Notes/Source.md': '[[Target]] one\n',
  'Other/Ref.md': '[r](../Notes/Target.md)\n', 'Other/Unrelated.md': 'u\n' };
function race(to, interleave) {
  seed(hub, raceFiles, ['Archive']);
  let attempts = 0;
  const o = mv('m1', 'Notes/Target.md', to, {}, { beforeSubmit: (attempt) => { attempts = attempt; interleave(attempt); } });
  return { o, attempts };
}
group('race-affected-note-edited', () => {
  const { o, attempts } = race('Notes/Goal.md', (a) => a === 1 && sync.external(hub, 'device-edit', [
    { kind: 'edit', path: 'Notes/Source.md', body: '[[Target]] one\nconcurrent line [[Target#H]]\n' }]));
  expectAtlas(relocated(raceFiles, 'Notes/Target.md', 'Notes/Goal.md'), {
    'Notes/Source.md': '[[Goal]] one\nconcurrent line [[Goal#H]]\n', 'Other/Ref.md': '[r](../Notes/Goal.md)\n' });
  assert.equal(attempts, 2);
  moved(o, 3);
  assert.deepEqual(receipts(), ['device-edit', 'm1']);
  ok('first submit refused (Atlas moved past P); replanned against the edit: concurrent line kept and its new link repaired too');
});
group('race-new-inbound-link', () => {
  const { o, attempts } = race('Notes/Goal.md', (a) => a === 1 && sync.external(hub, 'device-create', [
    { kind: 'create', path: 'Other/New.md', body: '[[Notes/Target]] new\n' }]));
  assert.equal(attempts, 2);
  moved(o, 3);
  assert.equal(atlas(hub)['Other/New.md'], '[[Goal]] new\n');
  ok('a note created between plan and submit with an inbound link is included after the refusal and replan');
});
group('race-same-file-renamed', () => {
  const { o, attempts } = race('Notes/Goal.md', (a) => a === 1 && assert.equal(mv('other-op', 'Notes/Target.md', 'Notes/Elsewhere.md').kind, 'moved'));
  assert.equal(attempts, 1);
  assert.equal(o.kind, 'not-moved');
  assert.equal(o.reason, 'source-missing');
  assert.equal(describe(o), 'Not moved: there is nothing at the source path. Nothing was changed.');
  assert.deepEqual(receipts(), ['other-op']);
  assert.equal(atlas(hub)['Notes/Source.md'], '[[Elsewhere]] one\n');
  ok('another rename of the same file wins first; this move is refused on replan, no receipt, no stale rewrite');
});
group('race-destination-occupied', () => {
  const { o } = race('Notes/Goal.md', (a) => a === 1 && sync.external(hub, 'device-create', [
    { kind: 'create', path: 'Notes/Goal.md', body: 'someone else\n' }]));
  assert.equal(o.kind, 'not-moved');
  assert.equal(o.reason, 'destination-occupied');
  expectAtlas({ ...raceFiles, 'Notes/Goal.md': 'someone else\n' });
  ok('destination created concurrently: not moved, nothing overwritten, original links untouched');
});
group('race-duplicate-name', () => {
  const { o, attempts } = race('Archive/Target.md', (a) => a === 1 && sync.external(hub, 'device-create', [
    { kind: 'create', path: 'Other/Target.md', body: 'dup\n' }]));
  assert.equal(linksOf('Notes/Source.md').links[0].result, 'Archive/Target.md', 'link must still point at the moved file');
  expectAtlas({ ...relocated(raceFiles, 'Notes/Target.md', 'Archive/Target.md'), 'Other/Target.md': 'dup\n' }, {
    'Notes/Source.md': '[[Archive/Target]] one\n', 'Other/Ref.md': '[r](../Archive/Target.md)\n',
    'Archive/Target.md': '# T\n[[../Notes/Source]]\n' });
  assert.equal(attempts, 2);
  moved(o, 3);
  ok('planned [[Target]] needed no rewrite; a concurrent duplicate would capture it: replan pins [[Archive/Target]]');
});
group('race-target-edited', () => {
  const { o, attempts } = race('Archive/Target.md', (a) => a === 1 && sync.external(hub, 'device-edit', [
    { kind: 'edit', path: 'Notes/Target.md', body: '# T changed\n[[./Source]] [u](../Other/Unrelated.md) [[./Source#New]]\n' }]));
  assert.equal(attempts, 2);
  moved(o, 3);
  assert.equal(atlas(hub)['Archive/Target.md'], '# T changed\n[[../Notes/Source]] [u](../Other/Unrelated.md) [[../Notes/Source#New]]\n');
  ok('the moved note itself edited concurrently: its new text is kept and its own relative links repaired');
});
group('race-churn-limit', () => {
  const { o, attempts } = race('Notes/Goal.md', (a) => sync.external(hub, `churn-${a}`, [{ kind: 'edit', path: 'Other/Unrelated.md', body: `u${a}\n` }]));
  assert.equal(attempts, ATTEMPTS);
  assert.equal(o.kind, 'not-moved');
  assert.equal(o.reason, 'atlas-kept-changing');
  assert.equal(describe(o), 'Not moved: the Atlas kept changing, try again. Nothing was changed.');
  expectAtlas({ ...raceFiles, 'Other/Unrelated.md': `u${ATTEMPTS}\n` });
  assert.deepEqual(receipts(), ['churn-1', 'churn-2', 'churn-3']);
  ok(`constant churn: ${ATTEMPTS} refusals, then not-moved with no receipt and no partial change`);
});

group('sync-refusal-recorded', () => {
  seed(hub, raceFiles);
  const o = mv('m1', 'Notes/Target.md', 'Notes/Has Space.md');
  assert.equal(o.kind, 'not-moved');
  assert.equal(o.reason, 'sync-unsupported-name');
  assert.equal(describe(o), 'Not moved: Sync refused it (unsupported-name). Nothing was changed.');
  expectAtlas(raceFiles);
  assert.equal(generation(), 1);
  assert.deepEqual(mv('m1', 'Notes/Target.md', 'Notes/Has Space.md'), o);
  assert.equal(mv('m1', 'Notes/Target.md', 'Notes/Goal.md').kind, 'rejected');
  ok('Sync refusal at the planned position is a recorded not-moved outcome: same id returns it again, different input under it is rejected');
  ok('LIMIT: the Sync prototype only admits ASCII [A-Za-z0-9_.-] names for moves/creates');
});

// Review N5 (c18): destination spellings are validated before planning; the occupied check covers every accepted spelling.
group('destination-validation', () => {
  const files = { 'Notes/Target.md': 't\n', 'Notes/Source.md': '[t](Target.md)\n', 'Goal.md': 'root\n', 'Notes/Taken.md': 'x\n', 'Notes/Café.md': 'c\n' };
  seed(hub, files);
  for (const [op, to] of [['v1', '/Free.md'], ['v2', '/Goal.md'], ['v3', 'Notes//Free.md'], ['v4', 'Notes/./Free.md'], ['v5', 'Notes/Free.md/'], ['v6', 'Notes/Target.md']]) {
    const o = mv(op, 'Notes/Target.md', to);
    expectAtlas(files);
    assert.equal(generation(), 1, `${to}: nothing may be committed`);
    assert.deepEqual([o.kind, o.reason], ['rejected', 'invalid-input'], `${to}: ${describe(o)}`);
  }
  ok('leading /, empty, . and trailing segments and a move onto itself are rejected as invalid input; nothing committed');
  for (const [op, to] of [['v7', 'Notes/taken.md'], ['v8', 'Goal.md'], ['v9', 'Notes/Cafe\u0301.md']]) {
    const o = mv(op, 'Notes/Target.md', to);
    assert.deepEqual([o.kind, o.reason], ['not-moved', 'destination-occupied'], `${to}: ${describe(o)}`);
  }
  assert.deepEqual(receipts(), []);
  expectAtlas(files);
  ok('case-variant, root and NFD spellings of an occupied destination are refused by Notes before Sync; no receipt');
});

// ---------- recovery ----------

function crashes(action, setup, input, expectRepaired, expectedFiles) {
  for (const fault of ['sql-committed', 'planned', 'bytes-staged', 'staged', 'displaced', 'response-lost']) {
    setup();
    const g0 = generation();
    const before = atlas(hub), publishedBefore = published(hub);
    const first = child(action, input, fault);
    assert.equal(first.kind, 'unknown', `${fault}: process must have been killed`);
    const committed = !['planned', 'bytes-staged'].includes(fault);
    assert.equal(generation(), g0 + (committed ? 1 : 0), fault);
    assert.equal(receipts().includes(input.op), committed, fault);
    if (!committed) assert.deepEqual(atlas(hub), before);
    if (fault === 'sql-committed') assert.deepEqual(published(hub), publishedBefore, 'tree not yet published');
    indexStep(hub);
    coherent(hub);
    const seen = atlas(hub);
    assert(same(seen, before) || same(seen, expectedFiles()),
      `${fault}: a reader sees half a move: ${JSON.stringify(seen)}`);
    const retry = child(action, input);
    assert.equal(retry.kind, action === 'move' ? 'moved' : 'retargeted', `${fault}: ${describe(retry)}`);
    assert.equal(retry.repaired, expectRepaired);
    assert.equal(generation(), g0 + 1, `${fault}: exactly one commit`);
    assert.deepEqual(atlas(hub), expectedFiles(), fault);
    assert.deepEqual(published(hub), atlas(hub), `${fault}: published tree repaired before answering`);
    assert.deepEqual(child(action, input), retry, `${fault}: repeat returns the original outcome`);
    const reuse = child(action, { ...input, to: `${input.to}x` });
    assert.equal(reuse.kind, 'rejected', `${fault}: ${describe(reuse)}`);
    assert.equal(describe(reuse), `Rejected: operation id ${input.op} was already used for a different request. Nothing was changed.`);
    assert.equal(generation(), g0 + 1);
    indexStep(hub);
    coherent(hub);
    ok(`SIGKILL ${fault}: caller sees unknown; ${committed ? 'commit survived' : 'nothing committed'}; same-id retry -> one commit, original outcome; changed input under that id rejected`);
  }
}
// Review N2 (c20): a same-identity, same-input retry overtakes the in-flight original after an unrelated change.
group('retry-overtakes-original', () => {
  seed(hub, raceFiles);
  let inner;
  const outer = mv('m1', 'Notes/Target.md', 'Notes/Goal.md', {}, { beforeSubmit: (a) => {
    if (a !== 1) return;
    sync.external(hub, 'device-edit', [{ kind: 'edit', path: 'Other/Unrelated.md', body: 'u2\n' }]);
    inner = mv('m1', 'Notes/Target.md', 'Notes/Goal.md');
  } });
  assert.equal(inner.kind, 'moved', describe(inner));
  const outcome = ({ index, ...rest }) => rest;
  assert.deepEqual(outcome(outer), outcome(inner));
  assert.equal(generation(), 3);
  assert.deepEqual(receipts(), ['device-edit', 'm1']);
  ok('the overtaken original returns the retry\'s committed outcome (one of the four), not an error; one commit, one receipt');
});
// Review N2 (c15): a rewrite that fails its own re-parse check is listed, not thrown.
group('repair-self-check-listed', () => {
  const files = { 'Notes/Target.md': 't\n', 'Notes/S.md': '` lone backtick, then [t](./Target.md)\n', 'Notes/R.md': '[r](./Target.md)\n' };
  seed(hub, files, ['Odd`Dir']);
  const o = mv('m1', 'Notes/Target.md', 'Odd`Dir/Target.md');
  moved(o, 1, 1);
  assert.deepEqual(o.review.map((r) => [r.note, r.link, r.reason]), [['Notes/S.md', '[t](./Target.md)', 'no-verified-spelling']]);
  expectAtlas(relocated(files, 'Notes/Target.md', 'Odd`Dir/Target.md'), { 'Notes/R.md': '[r](../Odd`Dir/Target.md)\n' });
  ok('the new path\'s backtick would pair with a lone backtick and swallow the link: that note is listed (no-verified-spelling), the move proceeds');
});

group('crash-move', () => {
  const files = { 'Notes/Target.md': '# T\n', 'Notes/Source.md': '[[Target]] one\n', 'Other/Ref.md': '[r](../Notes/Target.md)\n' };
  crashes('move', () => seed(hub, files), { op: 'op-move', from: 'Notes/Target.md', to: 'Notes/Goal.md' }, 2,
    () => ({ ...relocated(files, 'Notes/Target.md', 'Notes/Goal.md'), 'Notes/Source.md': '[[Goal]] one\n', 'Other/Ref.md': '[r](../Notes/Goal.md)\n' }));
});
const closed = pick('Closed/', 'External/', 'Toggle/');
const ext = (id, list) => { assert.equal(sync.external(hub, id, list).kind, 'accepted'); indexStep(hub); };
function externalMove(files = closed, dirs = []) {
  seed(hub, files, dirs);
  ext('scan-1', [{ kind: 'move', path: 'Closed/Target.md', to: 'Closed/Renamed.md' }]);
}
group('crash-retarget', () => {
  crashes('retarget', externalMove, { op: 'op-rt', from: 'Closed/Target.md', to: 'Closed/Renamed.md' }, 2, () => ({
    ...relocated(closed, 'Closed/Target.md', 'Closed/Renamed.md'), 'Closed/Source.md': '[[Renamed]]\n[link](Renamed.md)\n' }));
});
group('index-atomic-reader', async () => {
  const files = { 'Notes/Target.md': '# T\n', 'Notes/Source.md': '[[Target]] one\n', 'Other/Ref.md': '[r](../Notes/Target.md)\n' };
  seed(hub, files);
  const o = mv('m1', 'Notes/Target.md', 'Notes/Goal.md', {}, { beforeSubmit: () => setWorker('stopped') });
  moved(o, 2);
  assert.equal(o.index.state, 'stopped');
  assert.match(describe(o), /Search index: stopped; the move itself is saved/);
  const event = sync.feed(position('g1'), 1).events[0];
  const change = sync.changes(hub, event).event;
  assert.equal(change.upserted.length, 3);
  const view = () => { const s = coherent(hub); const rows = serving().entries; return [s.position, rows.map((r) => r.path).sort()]; };
  const old = view();
  for (const abort of [true, false]) {
    const release = await paused(applySQL('g1', change));
    assert.deepEqual(view(), old, 'reader during the open apply transaction sees none of the commit');
    await release(abort);
    if (abort) assert.deepEqual(view(), old, 'aborted apply leaves the old coherent index');
  }
  assert.equal(view()[0], 2);
  assert(view()[1].includes('Notes/Goal.md') && !view()[1].includes('Notes/Target.md'));
  assert.equal(serving().entries.find((r) => r.path === 'Notes/Source.md').body, '[[Goal]] one\n');
  ok('index applies the move commit (rename + 2 rewrites) in one transaction: readers see all of it or none, even across an aborted apply');
});
group('durable-move-index-failure', () => {
  const files = { 'Notes/Target.md': '# T\n', 'Notes/Source.md': '[[Target]] one\n' };
  seed(hub, files);
  const o = mv('m1', 'Notes/Target.md', 'Notes/Goal.md', {}, { beforeSubmit: () => setWorker('failing') });
  moved(o, 1);
  assert.equal(o.index.state, 'failed');
  assert.match(o.index.error, /injected projection failure/);
  assert.equal(describe(o), "Moved Notes/Target.md → Notes/Goal.md. All 1 affected links repaired (all links this prototype's parser recognises). (Search index: failed; the move itself is saved.)");
  assert.equal(coherent(hub).position, 1);
  const again = mv('m1', 'Notes/Target.md', 'Notes/Goal.md');
  assert.equal(again.kind, 'moved');
  assert.equal(generation(), 2);
  setWorker('running');
  assert.equal(indexStep(hub), 'ok');
  assert.equal(coherent(hub).position, 2);
  assert.equal(linksOf('Notes/Source.md').links[0].result, 'Notes/Goal.md');
  ok('durable move + failed indexing stays "moved" (also on lookup); the index recovers from its checkpoint without a second move');
});

// ---------- index states ----------

const indexFiles = { 'Notes/Target.md': '# T\n', 'Notes/Source.md': '[[Target]] one\n' };
group('index-lagging', () => {
  seed(hub, indexFiles, ['Empty']);
  setWorker('stopped');
  sync.external(hub, 'device-edit', [{ kind: 'edit', path: 'Notes/Source.md', body: '[[Target]] one\n[[Target]] added while lagging\n' }]);
  assert.equal(indexStatus().state, 'stopped');
  setWorker('running');
  assert.equal(indexStatus().state, 'catching-up');
  const o = mv('m1', 'Notes/Target.md', 'Notes/Goal.md');
  moved(o, 2);
  assert.equal(atlas(hub)['Notes/Source.md'], '[[Goal]] one\n[[Goal]] added while lagging\n');
  ok('index behind the Atlas: the move waited until the index covered the head, so the link added meanwhile was repaired');
});
function stoppedOrFailed(state) {
  seed(hub, indexFiles, ['Empty', 'Dest']);
  setWorker(state);
  sync.external(hub, 'device-edit', [{ kind: 'edit', path: 'Notes/Source.md', body: '[[Target]] two\n' }]);
  indexStep(hub);
  const t0 = performance.now();
  const o = mv('m1', 'Notes/Target.md', 'Notes/Goal.md', {}, { waitMs: 800 });
  const waited = performance.now() - t0;
  assert.equal(o.kind, 'not-moved');
  assert.equal(o.reason, 'index-not-ready');
  assert.equal(o.index.state, state === 'failing' ? 'failed' : state);
  assert(waited >= 800 && waited < 5000, `bounded wait ${waited}`);
  assert.equal(describe(o), `Not moved: the link index has not caught up with the Atlas (index: ${o.index.state}). Nothing was changed.`);
  assert.equal(receipts().includes('m1'), false);
  ok(`index ${o.index.state}: waited ${Math.round(waited)} ms (bound 800 ms) then refused "index not ready"; nothing changed`);
  const t1 = performance.now();
  const empty = mv('m2', 'Empty', 'Dest/Empty', {}, { waitMs: 800 });
  moved(empty, 0);
  assert(performance.now() - t1 < 800, 'empty folder must not wait for the index');
  ok(`empty folder moved without the index in ${Math.round(performance.now() - t1)} ms`);
  const skip = mv('m3', 'Notes/Target.md', 'Notes/Goal.md', { noRepair: true }, { waitMs: 800 });
  assert.equal(skip.kind, 'moved');
  assert.equal(skip.skipped, true);
  assert.match(describe(skip), /^Moved Notes\/Target\.md → Notes\/Goal\.md\. Links were NOT repaired \(--no-repair was requested\)\./);
  assert.equal(atlas(hub)['Notes/Source.md'], '[[Target]] two\n');
  ok('--no-repair moves anyway and says links were not repaired; the link is left as written');
}
group('index-stopped', () => stoppedOrFailed('stopped'));
group('index-failed', () => stoppedOrFailed('failing'));
group('index-rebuilding', () => {
  seed(hub, indexFiles);
  setWorker('rebuilding');
  sync.external(hub, 'device-edit', [{ kind: 'edit', path: 'Notes/Source.md', body: '[[Target]] three\n' }]);
  const o = mv('m1', 'Notes/Target.md', 'Notes/Goal.md', {}, { waitMs: 500 });
  assert.equal(o.reason, 'index-not-ready');
  assert.equal(o.index.state, 'rebuilding');
  assert.equal(coherent(hub).position, 1, 'old generation keeps serving its own coherent position while rebuilding');
  ok('rebuilding: the old generation serves stale-but-coherent reads; a move that needs repair refuses');
  rebuild(hub, 'g2');
  const after = mv('m1', 'Notes/Target.md', 'Notes/Goal.md');
  moved(after, 1);
  assert.equal(atlas(hub)['Notes/Source.md'], '[[Goal]] three\n');
  ok('after the rebuild publishes, the same request (refusals left no receipt) moves and repairs');
});

// ---------- external moves ----------

group('external-plain-move', () => {
  externalMove();
  assert.notEqual(idAt('Closed/Renamed.md'), undefined);
  assert.equal(JSON.stringify(sync.accepted().rows).includes('"Closed/Target.md"'), false);
  const links = linksOf('Closed/Source.md').links.map((l) => l.result);
  assert.deepEqual(links, ['missing', 'Toggle/Target.md']);
  ok('external move reached Sync as removal + creation (new identity); [[Closed/Target]] is broken and [link](Target.md) silently switched to Toggle/Target.md');
  assert.deepEqual(suggestions(hub).pending, [{ position: 2, from: 'Closed/Target.md', to: 'Closed/Renamed.md',
    recorded: [{ note: 'Closed/Source.md', link: '[[Closed/Target]]', now: 'missing' }, { note: 'Closed/Source.md', link: '[link](Target.md)', now: 'Toggle/Target.md' }],
    rewrite: [{ note: 'Closed/Source.md', link: '[[Closed/Target]]' }, { note: 'Closed/Source.md', link: '[link](Target.md)' }], review: [] }]);
  ok('one suggestion listing each recorded link (note, authored text, what it resolves to now), including the silently switched one');
  const o = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.equal(o.kind, 'retargeted');
  assert.equal(o.repaired, 2);
  assert.equal(describe(o), "Retargeted links for Closed/Target.md → Closed/Renamed.md. All 2 affected links repaired (all links this prototype's parser recognises).");
  expectAtlas(relocated(closed, 'Closed/Target.md', 'Closed/Renamed.md'), { 'Closed/Source.md': '[[Renamed]]\n[link](Renamed.md)\n' });
  assert.deepEqual(suggestions(hub).pending, []);
  assert.equal(generation(), 3);
  ok('confirmed retarget is one all-or-nothing batch; afterwards nothing is left to suggest');
});
// Q59/Q65 (review c14): a link written after the external move is not recorded, so retarget never rewrites or lists it.
group('external-retarget-written-after-move', () => {
  externalMove();
  assert.equal(sync.external(hub, 'device-create', [{ kind: 'create', path: 'Closed/New.md', body: '[[Target]] written after the move; means Toggle\n' }]).kind, 'accepted');
  indexStep(hub);
  assert.equal(linksOf('Closed/New.md').links[0].result, 'Toggle/Target.md');
  const listed = suggestions(hub).pending;
  const o = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.equal(atlas(hub)['Closed/New.md'], '[[Target]] written after the move; means Toggle\n', 'a link written after the move must not be rewritten');
  assert.equal(linksOf('Closed/New.md').links[0].result, 'Toggle/Target.md');
  assert.equal(atlas(hub)['Closed/Source.md'], '[[Renamed]]\n[link](Renamed.md)\n');
  assert.deepEqual([o.kind, o.repaired, o.review], ['retargeted', 2, []], 'Q65: a link that was not recorded is never listed');
  assert.equal(describe(o), "Retargeted links for Closed/Target.md → Closed/Renamed.md. All 2 affected links repaired (all links this prototype's parser recognises).");
  ok('only the 2 recorded links were rewritten; [[Target]] written after the move still means Toggle/Target.md and is neither rewritten nor listed');
  assert.deepEqual(listed.map((s) => [s.recorded.length, s.rewrite.length, s.review]), [[2, 2, []]]);
  ok('the suggestion showed it beforehand: 2 recorded links to rewrite, nothing else');
});
// Q59: a recorded note edited after the external move is listed, never rewritten.
group('external-retarget-note-edited', () => {
  externalMove();
  const edited = '[[Closed/Target]]\n[link](Target.md)\nedited after the move\n';
  assert.equal(sync.external(hub, 'device-edit', [{ kind: 'edit', path: 'Closed/Source.md', body: edited }]).kind, 'accepted');
  indexStep(hub);
  const listed = suggestions(hub).pending;
  const o = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.equal(atlas(hub)['Closed/Source.md'], edited, 'a note changed since the move must not be rewritten');
  assert.deepEqual([o.kind, o.repaired, o.review.map((r) => [r.note, r.link, r.reason])], ['retargeted', 0, [
    ['Closed/Source.md', '[[Closed/Target]]', 'note-changed-since-move'], ['Closed/Source.md', '[link](Target.md)', 'note-changed-since-move']]]);
  ok('the recorded note changed after the move: its links are listed (note-changed-since-move), its bytes untouched');
  assert.equal(generation(), 3, 'nothing to rewrite: no Sync commit');
  assert.deepEqual(receipts(), ['device-edit', 'scan-1']);
  ok('nothing to rewrite, so no Sync batch was submitted (no empty commit, no receipt)');
  assert.deepEqual(listed.map((s) => [s.recorded.map((r) => r.now), s.rewrite.length, s.review.length]), [[['missing', 'Toggle/Target.md'], 0, 2]]);
  ok('the suggestion showed 2 recorded links, 0 to rewrite and 2 for review before confirmation');
  assert.deepEqual(retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' }), o);
  assert.equal(generation(), 3);
  ok('repeating the no-op retarget with the same id and unchanged state gives the same answer (it reserved nothing)');
  assert.equal(suggestions(hub).pending.length, 1, 'a suggestion with listed links stays until dismissed');
  const d = notes.dismiss(hub, { from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.deepEqual(d, { kind: 'dismissed', from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.deepEqual(suggestions(hub).pending, []);
  assert.equal(retarget(hub, { op: 'rt2', from: 'Closed/Target.md', to: 'Closed/Renamed.md' }).reason, 'no-valid-suggestion');
  assert.deepEqual(notes.dismiss(hub, { from: 'Closed/Target.md', to: 'Closed/Renamed.md' }), { kind: 'not-dismissed', reason: 'no-valid-suggestion' });
  assert.equal(atlas(hub)['Closed/Source.md'], edited);
  assert.equal(generation(), 3);
  ok('dismiss removes the suggestion without touching any note or committing anything; it cannot be retargeted afterwards');
});
// Review B1 (q59g): the recorded note changed and a same-named root file now captures its recorded link.
group('external-retarget-changed-note-switched', () => {
  const files = { 'Closed/Target.md': '# T\n', 'Closed/Source.md': 'see [[Target]]\n', 'Closed/Second.md': 'second [[Closed/Target]]\n' };
  externalMove(files);
  ext('device-edit', [{ kind: 'edit', path: 'Closed/Source.md', body: 'see [[Target]]\nunrelated line\n' }]);
  ext('device-create', [{ kind: 'create', path: 'Target.md', body: 'unrelated root\n' }]);
  assert.equal(linksOf('Closed/Source.md').links[0].result, 'Target.md');
  const listed = suggestions(hub).pending;
  const o = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.deepEqual(o.review.map((r) => [r.note, r.link, r.reason]), [['Closed/Source.md', '[[Target]]', 'note-changed-since-move']],
    'a recorded link in a changed note that now points elsewhere must be listed');
  assert.doesNotMatch(describe(o), /All/);
  assert.equal(o.repaired, 1);
  assert.equal(atlas(hub)['Closed/Source.md'], 'see [[Target]]\nunrelated line\n');
  assert.equal(atlas(hub)['Closed/Second.md'], 'second [[Renamed]]\n');
  ok('q59g: [[Target]] in the edited note (now captured by root Target.md) is listed note-changed-since-move, never rewritten; "All" is not printed');
  assert.deepEqual(listed[0].recorded, [{ note: 'Closed/Source.md', link: '[[Target]]', now: 'Target.md' }, { note: 'Closed/Second.md', link: '[[Closed/Target]]', now: 'missing' }]);
  assert.deepEqual(suggestions(hub).pending.map((s) => [s.rewrite, s.review.map((r) => r.reason)]), [[[], ['note-changed-since-move']]]);
  ok('the suggestion stays with the listed link until dismissed');
});
// q59b and review B1 (q59b2): a recorded note moved through OS qualifies while unedited; once edited, its links are listed.
group('external-retarget-note-moved', () => {
  externalMove(closed, ['Other']);
  moved(mv('m1', 'Closed/Source.md', 'Other/Source.md'), 0);
  let o = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.equal(atlas(hub)['Other/Source.md'], '[[Renamed]]\n[link](../Closed/Renamed.md)\n');
  assert.deepEqual([o.repaired, o.review], [2, []]);
  ok('q59b: the recorded note was moved through OS but not edited: its recorded links are rewritten from its new folder');
  const files = { 'Closed/Target.md': '# T\n', 'Closed/Source.md': '[[./Target]] [d](./Target.md)\n', 'Closed/Second.md': '[[Closed/Target]]\n' };
  externalMove(files, ['Other']);
  moved(mv('m1', 'Closed/Source.md', 'Other/Source.md'), 0);
  ext('device-edit', [{ kind: 'edit', path: 'Other/Source.md', body: '[[./Target]] [d](./Target.md)\nedited\n' }]);
  o = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.deepEqual(o.review.map((r) => [r.note, r.link, r.reason]), [['Other/Source.md', '[[./Target]]', 'note-changed-since-move'], ['Other/Source.md', '[d](./Target.md)', 'note-changed-since-move']],
    'recorded links in a moved and edited note must be listed');
  assert.doesNotMatch(describe(o), /All/);
  assert.equal(atlas(hub)['Other/Source.md'], '[[./Target]] [d](./Target.md)\nedited\n');
  assert.equal(atlas(hub)['Closed/Second.md'], '[[Renamed]]\n');
  ok('q59b2: moved and edited note: both strict relative links listed note-changed-since-move; the other note repaired; no "All"');
});
// Q65 rule 2 (review B2, q59k): a link recorded by an earlier pending suggestion is not recorded again by a later one.
group('external-two-pending-same-link', () => {
  externalMove();
  ext('scan-2', [{ kind: 'move', path: 'Toggle/Target.md', to: 'Toggle/Moved.md' }]);
  const listed = suggestions(hub).pending;
  const o2 = retarget(hub, { op: 'rt2', from: 'Toggle/Target.md', to: 'Toggle/Moved.md' });
  assert.equal(atlas(hub)['Closed/Source.md'], closed['Closed/Source.md'], 'the later suggestion must not rewrite a link the earlier one recorded');
  assert.deepEqual([o2.kind, o2.repaired, o2.review], ['retargeted', 1, []]);
  assert.equal(atlas(hub)['Toggle/Source.md'], '[[Moved]]\n');
  ok('the second retarget rewrote only its own recorded link; [link](Target.md), silently switched by the first outside move, was left to the first suggestion');
  assert.deepEqual(listed.map((s) => [s.from, s.recorded.map((r) => `${r.note}: ${r.link}`)]), [
    ['Closed/Target.md', ['Closed/Source.md: [[Closed/Target]]', 'Closed/Source.md: [link](Target.md)']],
    ['Toggle/Target.md', ['Toggle/Source.md: [[Toggle/Target]]']]]);
  ok('suggestions showed the switched link only under the earlier suggestion');
  const o1 = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.deepEqual([o1.repaired, o1.review], [2, []]);
  assert.equal(atlas(hub)['Closed/Source.md'], '[[Renamed]]\n[link](Renamed.md)\n');
  assert.deepEqual(suggestions(hub).pending, []);
  ok('the first retarget then sends both its links to the file they were written for');
});
// Q65 rule 2 by pin (review B1, a3.4): a link an earlier pending suggestion claims stays claimed after its note changes.
const twoMovesEdited = '[[Closed/Target]]\n[link](Target.md)\nunrelated\n';
group('external-rule2-note-edited', () => {
  externalMove();
  ext('device-edit', [{ kind: 'edit', path: 'Closed/Source.md', body: twoMovesEdited }]);
  ext('scan-2', [{ kind: 'move', path: 'Toggle/Target.md', to: 'Toggle/Moved.md' }]);
  const o2 = retarget(hub, { op: 'rt2', from: 'Toggle/Target.md', to: 'Toggle/Moved.md' });
  assert.equal(atlas(hub)['Closed/Source.md'], twoMovesEdited, 'a later suggestion must not rewrite a link the earlier one still claims after its note changed');
  assert.equal(describe(o2), "Retargeted links for Toggle/Target.md → Toggle/Moved.md. All 1 affected links repaired (all links this prototype's parser recognises).");
  assert.equal(atlas(hub)['Toggle/Source.md'], '[[Moved]]\n');
  ok('a3.4: Closed/Source.md was edited between the two outside moves; the second retarget rewrote only Toggle/Source.md and left [link](Target.md) to the first suggestion');
  assert.deepEqual(suggestions(hub).pending.map((s) => [s.from, s.review.map((r) => [r.note, r.link, r.reason])]), [['Closed/Target.md', [
    ['Closed/Source.md', '[[Closed/Target]]', 'note-changed-since-move'], ['Closed/Source.md', '[link](Target.md)', 'note-changed-since-move']]]]);
  ok('the first suggestion still lists both its links (note-changed-since-move)');
});
// Review B1, a3.5: the same with `retarget` and no argument.
group('external-rule2-retarget-all', () => {
  externalMove();
  ext('device-edit', [{ kind: 'edit', path: 'Closed/Source.md', body: twoMovesEdited }]);
  ext('scan-2', [{ kind: 'move', path: 'Toggle/Target.md', to: 'Toggle/Moved.md' }]);
  const o = retarget(hub, { op: 'rt-all', position: suggestions(hub).position });
  assert.equal(atlas(hub)['Closed/Source.md'], twoMovesEdited, 'the batch must not rewrite a link it lists for the earlier suggestion');
  assert.deepEqual([o.kind, o.repaired, o.review.map((r) => [r.note, r.link, r.reason])], ['retargeted', 1, [
    ['Closed/Source.md', '[[Closed/Target]]', 'note-changed-since-move'], ['Closed/Source.md', '[link](Target.md)', 'note-changed-since-move']]], describe(o));
  assert.equal(atlas(hub)['Toggle/Source.md'], '[[Moved]]\n');
  ok('a3.5: retarget with no argument repairs Toggle/Source.md and lists both links of the edited note; none of them is rewritten');
});
// Review B1, a3.6: the change in between is a managed move's rewrite of another link in the recorded note.
group('external-rule2-managed-rewrite', () => {
  const files = { ...closed, 'Closed/Source.md': '[[Closed/Target]]\n[link](Target.md)\n[[Other]]\n', 'Closed/Other.md': '# other\n' };
  externalMove(files);
  const m = mv('m1', 'Closed/Other.md', 'Closed/Else.md');
  assert.equal(describe(m), "Moved Closed/Other.md → Closed/Else.md. All 1 affected links repaired (all links this prototype's parser recognises).");
  const changed = '[[Closed/Target]]\n[link](Target.md)\n[[Else]]\n';
  assert.equal(atlas(hub)['Closed/Source.md'], changed);
  ext('scan-2', [{ kind: 'move', path: 'Toggle/Target.md', to: 'Toggle/Moved.md' }]);
  const o = retarget(hub, { op: 'rt-all', position: suggestions(hub).position });
  assert.equal(atlas(hub)['Closed/Source.md'], changed, 'a link the earlier suggestion claims must stay its own after a managed move rewrote another link in the note');
  assert.deepEqual([o.kind, o.repaired, o.review.map((r) => [r.note, r.link, r.reason])], ['retargeted', 1, [
    ['Closed/Source.md', '[[Closed/Target]]', 'note-changed-since-move'], ['Closed/Source.md', '[link](Target.md)', 'note-changed-since-move']]], describe(o));
  assert.equal(atlas(hub)['Toggle/Source.md'], '[[Moved]]\n');
  ok('a3.6: the managed move rewrote [[Other]] in Closed/Source.md; the later outside move did not take [link](Target.md), and retarget with no argument lists it');
});
// Review L1 (a6.2): `retarget` with no argument applies only suggestions recorded at or before the position it was shown.
group('external-retarget-position-nothing-shown', () => {
  seed(hub, closed);
  const request = { op: 'same', position: suggestions(hub).position };
  const o = retarget(hub, request);
  assert.equal(describe(o), 'Not retargeted: that suggestion is no longer valid. Nothing was changed.');
  ext('scan-1', [{ kind: 'move', path: 'Closed/Target.md', to: 'Closed/Renamed.md' }]);
  const again = retarget(hub, request);
  assert.equal(atlas(hub)['Closed/Source.md'], closed['Closed/Source.md'], 'a suggestion recorded after the position the caller was shown must not be applied');
  assert.equal(generation(), 2);
  assert.deepEqual(receipts(), ['scan-1']);
  assert.deepEqual([again.kind, again.reason, again.newer], ['not-retargeted', 'no-valid-suggestion', 1]);
  assert.equal(describe(again), 'Not retargeted: that suggestion is no longer valid. Nothing was changed. 1 newer suggestion was not applied (it was recorded after the suggestions you confirmed).');
  ok('a6.2: nothing was pending when shown; the same request repeated after an outside move commits nothing and says 1 newer suggestion was not applied');
  const shown = suggestions(hub);
  assert.equal(shown.position, 2);
  const r = retarget(hub, { op: 'rt-shown', position: shown.position });
  assert.deepEqual([r.kind, r.repaired, r.review, r.newer], ['retargeted', 2, [], 0], describe(r));
  ok('after suggestions shows it (position 2), retarget with that position repairs both links');
});
// Review L1 (a6.4): a repeated no-op retarget never commits a suggestion that arrived after the caller's position.
group('external-retarget-position-newer-left', () => {
  externalMove();
  ext('device-edit', [{ kind: 'edit', path: 'Closed/Source.md', body: '[[Closed/Target]]\n[link](Target.md)\nedited after the move\n' }]);
  const request = { op: 'same', position: suggestions(hub).position };
  const o = retarget(hub, request);
  assert.deepEqual([o.kind, o.repaired, o.review.length], ['retargeted', 0, 2], describe(o));
  assert.equal(generation(), 3);
  ext('scan-2', [{ kind: 'move', path: 'Toggle/Target.md', to: 'Toggle/Moved.md' }]);
  const again = retarget(hub, request);
  assert.equal(atlas(hub)['Toggle/Source.md'], closed['Toggle/Source.md'], 'the same operation id must not apply a suggestion the caller was not shown');
  assert.equal(generation(), 4);
  assert.deepEqual(receipts(), ['device-edit', 'scan-1', 'scan-2']);
  assert.deepEqual([again.kind, again.repaired, again.review, again.newer], ['retargeted', 0, o.review, 1], describe(again));
  assert.equal(describe(again).split('\n')[0], 'Retargeted links for every pending suggestion. 1 newer suggestion was not applied (it was recorded after the suggestions you confirmed). 0 links repaired; 2 need review:');
  ok('a6.4: the repeated no-op lists the same 2 links, commits nothing and says 1 newer suggestion was not applied');
  assert.deepEqual(suggestions(hub).pending.map((s) => s.from), ['Closed/Target.md', 'Toggle/Target.md']);
  ok('the newer suggestion stays pending');
});
// Fourth review B1: a retarget at position p follows a resolved pairing only if it was recorded at or before p. `change` is
// the outside change after the caller was shown position 2; it pairs Closed/Renamed.md with `to` at position 3, nothing recorded.
function stalePositionPairing(change, to) {
  externalMove(closed, ['Elsewhere']);
  const shown = suggestions(hub);
  assert.deepEqual([shown.position, shown.pending.map((s) => [s.from, s.to, s.rewrite.length])], [2, [['Closed/Target.md', 'Closed/Renamed.md', 2]]]);
  ext('scan-2', change);
  const o = retarget(hub, { op: 'rt-stale', position: shown.position });
  assert.equal(atlas(hub)['Closed/Source.md'], closed['Closed/Source.md'], `a retarget at position 2 must not follow the pairing to ${to} recorded at position 3`);
  assert.equal(generation(), 3);
  assert.deepEqual(receipts(), ['scan-1', 'scan-2']);
  assert.deepEqual([o.kind, o.repaired, o.newer], ['retargeted', 0, 0], describe(o));
  assert.equal(describe(o), 'Retargeted links for every pending suggestion. 0 links repaired; 2 need review:\n'
    + '  - Closed/Source.md: [[Closed/Target]] (target-pending-outside-move)\n  - Closed/Source.md: [link](Target.md) (target-pending-outside-move)');
  ok(`the retarget at position 2 lists both links target-pending-outside-move and commits nothing; Closed/Source.md is unchanged`);
  const next = suggestions(hub);
  assert.deepEqual([next.position, next.pending.map((s) => [s.from, s.to, s.rewrite.length, s.review])], [3, [['Closed/Target.md', to, 2, []]]]);
  ok(`the suggestion stays; the next suggestions (position 3) shows Closed/Target.md -> ${to}`);
  assert.deepEqual(notes.dismiss(hub, { from: 'Closed/Target.md', to }), { kind: 'dismissed', from: 'Closed/Target.md', to });
  assert.deepEqual(suggestions(hub).pending, []);
  assert.equal(atlas(hub)['Closed/Source.md'], closed['Closed/Source.md']);
  assert.equal(generation(), 3);
  ok('the owner dismisses it; no note changed and nothing committed');
}
// x4a2: the shown file is deleted and an unrelated note with equal bytes is created in one outside change.
group('external-retarget-position-pairing-deleted', () => stalePositionPairing([{ kind: 'delete', path: 'Closed/Renamed.md' },
  { kind: 'create', path: 'Elsewhere/Unrelated.md', body: closed['Closed/Target.md'] }], 'Elsewhere/Unrelated.md'));
// x4a: the shown file is renamed outside OS again.
group('external-retarget-position-pairing-renamed', () => {
  stalePositionPairing([{ kind: 'move', path: 'Closed/Renamed.md', to: 'Closed/Final.md' }], 'Closed/Final.md');
});
// Fourth review N3: a position above the index's processed position was never shown, so it is refused.
group('external-retarget-position-above-index', () => {
  externalMove();
  assert.equal(suggestions(hub).position, 2);
  for (const position of [3, 1000000000]) {
    const o = retarget(hub, { op: `rt-${position}`, position });
    assert.equal(atlas(hub)['Closed/Source.md'], closed['Closed/Source.md'], `position ${position} is above the index position 2 and must apply nothing`);
    assert.deepEqual(o, { kind: 'rejected', reason: 'invalid-input' });
    assert.equal(describe(o), 'Rejected: invalid-input.');
  }
  assert.equal(generation(), 2);
  assert.deepEqual(receipts(), ['scan-1']);
  ok('positions 3 and 1000000000 (index at 2): Rejected: invalid-input; nothing changed, no receipt');
  const r = retarget(hub, { op: 'rt-2', position: 2 });
  assert.deepEqual([r.kind, r.repaired, r.review, r.newer], ['retargeted', 2, [], 0], describe(r));
  ok('position 2, the index position: both links repaired');
});
// LIMIT of supervisor default G4 (property F2): the spelling rule also matches a link a later repair wrote into a changed
// note, so the earlier suggestion shows one spurious review item until dismissed.
group('limit-spelling-rule-batch-rewrite', () => {
  const files = { 'Sib.md': '---\ntopics: ["[[A/Sub/Sib]]"]\n---\n[[Sib]]\n', 'A/Sub/Sib.md': 'sub\n', 'B/Ref.md': '[r](../Sib.md)\n' };
  seed(hub, files, ['C']);
  ext('scan-1', [{ kind: 'move', path: 'Sib.md', to: 'R1.md' }]);
  ext('device-edit', [{ kind: 'edit', path: 'B/Ref.md', body: '[r](../Sib.md)\nedited\n' }]);
  const first = retarget(hub, { op: 'rt1', position: suggestions(hub).position });
  assert.deepEqual([first.repaired, first.review.map((r) => [r.note, r.link, r.reason])], [1, [['B/Ref.md', '[r](../Sib.md)', 'note-changed-since-move']]], describe(first));
  assert.equal(atlas(hub)['R1.md'], '---\ntopics: ["[[A/Sub/Sib]]"]\n---\n[[R1]]\n');
  ok('the first suggestion rewrote R1.md\'s own [[Sib]] to [[R1]] and stays pending for the edited B/Ref.md');
  ext('scan-2', [{ kind: 'move', path: 'A/Sub/Sib.md', to: 'C/Sib.md' }]);
  const o = retarget(hub, { op: 'rt2', position: suggestions(hub).position });
  assert.equal(describe(o), 'Retargeted links for every pending suggestion. 1 links repaired; 2 need review:\n'
    + '  - R1.md: [[A/Sub/Sib]] (note-changed-since-move)\n  - B/Ref.md: [r](../Sib.md) (note-changed-since-move)');
  assert.equal(atlas(hub)['R1.md'], '---\ntopics: ["[[Sib]]"]\n---\n[[R1]]\n');
  assert.equal(linksOf('R1.md').links[0].result, 'C/Sib.md');
  ok('the batch rewrote the metadata link to [[Sib]] (C/Sib.md, the file it was written for), listed it under the earlier suggestion in the same answer, and did not print "All"');
  assert.deepEqual(suggestions(hub).pending.map((s) => [s.from, s.review.map((r) => [r.note, r.link, r.reason])]), [['Sib.md', [
    ['R1.md', '[[Sib]]', 'note-changed-since-move'], ['B/Ref.md', '[r](../Sib.md)', 'note-changed-since-move']]]]);
  ok('LIMIT (G4): the earlier suggestion now lists the [[Sib]] the batch wrote, because it has the spelling of its own recorded [[Sib]]');
  assert.equal(notes.dismiss(hub, { from: 'Sib.md', to: 'R1.md' }).kind, 'dismissed');
  assert.deepEqual(suggestions(hub).pending, []);
  assert.equal(atlas(hub)['R1.md'], '---\ntopics: ["[[Sib]]"]\n---\n[[R1]]\n');
  ok('dismiss clears it; no note changed');
});
// Q65 rule 3 (review N1, q59e): a managed move onto a pending suggestion's old path lists the recorded links it would affect.
group('external-move-onto-old-path', () => {
  externalMove({ ...closed, 'Closed/Other.md': '# other\n' });
  const o = mv('m1', 'Closed/Other.md', 'Closed/Target.md');
  assert.equal(atlas(hub)['Closed/Source.md'], closed['Closed/Source.md'], 'a managed move must not rewrite links recorded in a pending suggestion');
  assert.deepEqual([o.kind, o.repaired, o.review.map((r) => [r.note, r.link, r.reason])], ['moved', 0, [
    ['Closed/Source.md', '[[Closed/Target]]', 'pending-outside-move'], ['Closed/Source.md', '[link](Target.md)', 'pending-outside-move']]]);
  assert.doesNotMatch(describe(o), /All/);
  assert.equal(suggestions(hub).pending.length, 1);
  ok('the move onto the old path lists both recorded links (one would be captured, one rewritten) and rewrites neither');
  const r = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.deepEqual([r.repaired, r.review], [2, []]);
  assert.equal(atlas(hub)['Closed/Source.md'], '[[Renamed]]\n[link](Renamed.md)\n');
  moved(mv('m2', 'Closed/Target.md', 'Closed/Final.md'), 0);
  assert.equal(atlas(hub)['Closed/Source.md'], '[[Renamed]]\n[link](Renamed.md)\n');
  ok('retarget then repairs both to Closed/Renamed.md; moving the newcomer on changes nothing in Closed/Source.md');
});
// Q65 rule 4 (review N2, N3; q59h, q59i): retarget with no argument repairs a folder moved outside OS in one batch.
group('external-folder-move', () => {
  const files = { 'Proj/A.md': '# A\n[s](Sibling.md) [[./Sibling]] [b](B.md)\n', 'Proj/B.md': '# B\n', 'Proj/Sibling.md': 'sib\n',
    'Notes/Both.md': '[[Proj/A]] [[Proj/B]] [a](../Proj/A.md)\n' };
  seed(hub, files, ['Far']);
  ext('scan-1', [{ kind: 'move', path: 'Proj/A.md', to: 'Far/A.md' }, { kind: 'move', path: 'Proj/B.md', to: 'Far/B.md' }]);
  const o = retarget(hub, { op: 'rt-all', position: suggestions(hub).position });
  assert.equal(o.kind, 'retargeted', describe(o));
  expectAtlas(relocated(relocated(files, 'Proj/A.md', 'Far/A.md'), 'Proj/B.md', 'Far/B.md'), {
    'Far/A.md': '# A\n[s](../Proj/Sibling.md) [[../Proj/Sibling]] [b](B.md)\n', 'Notes/Both.md': '[[A]] [[B]] [a](../Far/A.md)\n' });
  assert.deepEqual([o.repaired, o.review], [5, []]);
  assert.equal(describe(o), "Retargeted links for every pending suggestion. All 5 affected links repaired (all links this prototype's parser recognises).");
  assert.equal(generation(), 3);
  assert.deepEqual(receipts(), ['rt-all', 'scan-1']);
  assert.deepEqual(suggestions(hub).pending, []);
  ok('one batch, one operation id: a note linking to both moved files and the moved note\'s own relative links are all repaired; [b](B.md) moved with its target and stays');
});
// Supervisor default (G1, G3): the created file or a recorded note removed later; its links are listed until dismissed.
group('external-removed-after-move', () => {
  externalMove();
  ext('device-delete', [{ kind: 'delete', path: 'Closed/Renamed.md' }]);
  assert.deepEqual(suggestions(hub).pending.map((s) => [s.from, s.rewrite, s.review.map((r) => [r.note, r.link, r.reason])]), [['Closed/Target.md', [], [
    ['Closed/Source.md', '[[Closed/Target]]', 'target-removed'], ['Closed/Source.md', '[link](Target.md)', 'target-removed']]]],
  'the moved file was deleted: its recorded links stay listed');
  const o = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' });
  assert.deepEqual([o.repaired, o.review.length], [0, 2]);
  assert.equal(generation(), 3);
  ok('created file deleted: both recorded links listed target-removed; retarget commits nothing');
  externalMove();
  ext('device-delete', [{ kind: 'delete', path: 'Closed/Source.md' }]);
  assert.deepEqual(suggestions(hub).pending.map((s) => [s.recorded.map((r) => r.now), s.review.map((r) => [r.note, r.reason])]), [[['note removed', 'note removed'], [
    ['Closed/Source.md', 'note-removed'], ['Closed/Source.md', 'note-removed']]]], 'the recorded note was deleted: its links stay listed');
  assert.equal(notes.dismiss(hub, { from: 'Closed/Target.md', to: 'Closed/Renamed.md' }).kind, 'dismissed');
  assert.deepEqual(suggestions(hub).pending, []);
  ok('recorded note deleted: its links listed note-removed until the suggestion is dismissed');
});
// Supervisor default (G5, review q59c): a second outside rename of the created file is followed.
group('external-two-renames', () => {
  externalMove();
  ext('scan-2', [{ kind: 'move', path: 'Closed/Renamed.md', to: 'Closed/Final.md' }]);
  assert.deepEqual(suggestions(hub).pending.map((s) => [s.from, s.to]), [['Closed/Target.md', 'Closed/Final.md']], 'the pending suggestion follows a later outside rename of its created file');
  const o = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Final.md' });
  assert.deepEqual([o.repaired, o.review], [2, []]);
  assert.equal(atlas(hub)['Closed/Source.md'], '[[Final]]\n[link](Final.md)\n');
  ok('two outside renames before confirmation: retarget sends the recorded links to the final file');
});
// Review N12 (q59q): two notes swapped outside OS in one change. Each old path is reoccupied; supervisor default G6
// keeps such suggestions, so the silently swapped links can be repaired.
group('external-swap', () => {
  seed(hub, { 'Notes/A.md': '# A\n', 'Notes/B.md': '# B\n', 'Notes/Ref.md': '[[A]] [b](B.md)\n' });
  ext('swap', [{ kind: 'delete', path: 'Notes/A.md' }, { kind: 'delete', path: 'Notes/B.md' },
    { kind: 'create', path: 'Notes/A.md', body: '# B\n' }, { kind: 'create', path: 'Notes/B.md', body: '# A\n' }]);
  assert.deepEqual(linksOf('Notes/Ref.md').links.map((l) => l.result), ['Notes/A.md', 'Notes/B.md']);
  assert.deepEqual(suggestions(hub).pending.map((s) => `${s.from} → ${s.to}`).sort(), ['Notes/A.md → Notes/B.md', 'Notes/B.md → Notes/A.md'],
    'a swap outside OS must leave a suggestion for each note');
  ok('both links silently swapped; one suggestion per swapped note');
  const o = retarget(hub, { op: 'rt-all', position: suggestions(hub).position });
  assert.deepEqual([o.kind, o.repaired, o.review], ['retargeted', 2, []], describe(o));
  assert.equal(atlas(hub)['Notes/Ref.md'], '[[B]] [b](A.md)\n');
  assert.deepEqual(suggestions(hub).pending, []);
  ok('retarget with no argument sends each link to the note it was written for, now at the other name');
});
// Q57 plus Q65: empty files are never paired (review q59r).
group('external-empty-files-not-paired', () => {
  seed(hub, { 'Notes/Empty.md': '', 'Notes/Ref.md': '[[Empty]]\n' });
  ext('scan-1', [{ kind: 'delete', path: 'Notes/Empty.md' }, { kind: 'create', path: 'Notes/Blank.md', body: '' }]);
  assert.deepEqual(suggestions(hub).pending, [], 'two unrelated empty notes must not be paired');
  assert.equal(linksOf('Notes/Ref.md').links[0].result, 'missing');
  ok('an empty note deleted and another created in one change: no suggestion; the link shows as broken');
});
group('external-move-plus-edit', () => {
  seed(hub, closed);
  sync.external(hub, 'scan-1', [{ kind: 'delete', path: 'Closed/Target.md' }, { kind: 'create', path: 'Closed/Renamed.md', body: '# Closed target\nedited\n' }]);
  indexStep(hub);
  assert.deepEqual(suggestions(hub).pending, []);
  assert.equal(linksOf('Closed/Source.md').links[0].result, 'missing');
  ok('removed and created bytes differ: no suggestion; the link shows as broken');
});
group('external-identical-files', () => {
  seed(hub, { ...closed, 'Closed/Copy.md': closed['Closed/Target.md'] });
  sync.external(hub, 'scan-1', [{ kind: 'move', path: 'Closed/Target.md', to: 'Closed/Renamed.md' }, { kind: 'move', path: 'Closed/Copy.md', to: 'Closed/Moved.md' }]);
  indexStep(hub);
  assert.deepEqual(suggestions(hub).pending, []);
  ok('two removed and two created files with the same bytes: pairing not unique, no suggestion');
  seed(hub, closed);
  sync.external(hub, 'scan-2', [{ kind: 'move', path: 'Closed/Target.md', to: 'Closed/Renamed.md' }, { kind: 'create', path: 'Closed/Dup.md', body: closed['Closed/Target.md'] }]);
  indexStep(hub);
  assert.deepEqual(suggestions(hub).pending, []);
  ok('one removed, two identical created: not unique both ways, no suggestion');
});
group('external-obsidian-renamed', () => {
  const stage = experiment.find((s) => s.stage === 'managed-move' && s.from === 'Moves/Target.md');
  const files = { ...pick('Moves/', 'Assets/', 'A/Unique.md'), 'Target.md': '# Root target\n' };
  seed(hub, files);
  sync.external(hub, 'obsidian-scan', [{ kind: 'move', path: 'Moves/Target.md', to: 'Moves/Renamed.md' },
    ...Object.entries(stage.after).map(([p, body]) => ({ kind: 'edit', path: p, body }))]);
  indexStep(hub);
  assert.deepEqual(suggestions(hub).pending, []);
  expectAtlas(relocated(files, 'Moves/Target.md', 'Moves/Renamed.md'), stage.after);
  assert.deepEqual(linksOf('Moves/Sub/Inside.md').links.map((l) => l.result), ['Moves/Renamed.md', 'Moves/Renamed.md', 'A/Unique.md']);
  ok('recorded Obsidian rename snapshot (rename + its own rewrites in one change): nothing left to repair, no suggestion');
  ok('Obsidian edits accepted as ordinary edits (its block-list YAML stays): no double repair, no undo');
});
group('external-retarget-race', () => {
  externalMove();
  let attempts = 0;
  const o = retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' }, { beforeSubmit: (a) => {
    attempts = a;
    if (a === 1) sync.external(hub, 'device-edit', [{ kind: 'edit', path: 'Closed/Source.md', body: '[[Closed/Target]]\n[link](Target.md)\n[[Closed/Target#Again]]\n' }]);
  } });
  assert.equal(atlas(hub)['Closed/Source.md'], '[[Closed/Target]]\n[link](Target.md)\n[[Closed/Target#Again]]\n');
  assert.equal(attempts, 2);
  assert.deepEqual([o.repaired, o.review.map((r) => r.reason)], [0, ['note-changed-since-move', 'note-changed-since-move', 'note-changed-since-move']]);
  ok('retarget refused once by a concurrent edit of the recorded note, replanned: that note changed since the move, so its 3 links are listed and its bytes kept');
  externalMove();
  const late = retarget(hub, { op: 'rt2', from: 'Closed/Target.md', to: 'Closed/Renamed.md' }, { beforeSubmit: (a) => {
    if (a === 1) sync.external(hub, 'device-edit', [{ kind: 'edit', path: 'Closed/Renamed.md', body: '# changed after the move\n' }]);
  } });
  assert.deepEqual([late.kind, late.repaired, late.review], ['retargeted', 2, []], describe(late));
  assert.equal(atlas(hub)['Closed/Source.md'], '[[Renamed]]\n[link](Renamed.md)\n');
  assert.equal(atlas(hub)['Closed/Renamed.md'], '# changed after the move\n');
  ok('supervisor default G2: the created file edited before submit is still the moved file (paired at the commit); replanned, the recorded links follow it');
});
group('external-rebuild-loses-suggestion', () => {
  externalMove();
  assert.equal(suggestions(hub).pending.length, 1);
  const warned = notes.rebuild(hub, 'g2');
  assert.deepEqual(warned, { kind: 'confirm-needed', pending: [{ from: 'Closed/Target.md', to: 'Closed/Renamed.md' }] }, 'Q66: an explicit rebuild must warn first, naming the pending suggestions');
  assert.equal(suggestions(hub).pending.length, 1);
  assert.equal(indexStatus().position, 2);
  ok('Q66: the rebuild refused without confirmation, naming Closed/Target.md → Closed/Renamed.md; nothing changed');
  assert.deepEqual(notes.rebuild(hub, 'g2', { confirm: true }), { kind: 'rebuilt', forgotten: [{ from: 'Closed/Target.md', to: 'Closed/Renamed.md' }] });
  assert.deepEqual(suggestions(hub).pending, []);
  assert.deepEqual(linksOf('Closed/Source.md').links.map((l) => l.result), ['missing', 'Toggle/Target.md']);
  assert.equal(retarget(hub, { op: 'rt1', from: 'Closed/Target.md', to: 'Closed/Renamed.md' }).reason, 'no-valid-suggestion');
  ok('LIMIT (Q66, accepted): the confirmed rebuild forgets the suggestion; [[Closed/Target]] stays visibly broken and [link](Target.md) stays silently switched to Toggle/Target.md with no reminder');
});

// ---------- measurement ----------

group('measure-inbound', () => {
  const files = { 'Hub/Center.md': '# Top\n' };
  for (let i = 0; i < 300; i++) files[`Many/N${String(i).padStart(3, '0')}.md`] = `note ${i} links [[Center]] here\n`;
  files['Many/Dense.md'] = Array.from({ length: 100 }, (_, i) => `${i} [c](../Hub/Center.md#Top) [[Hub/Center|label ${i}]]`).join('\n');
  seed(hub, files);
  let planned = 0;
  const t0 = performance.now();
  // Stop the worker after planning so submit and indexing are timed separately.
  const o = mv('m1', 'Hub/Center.md', 'Hub/Core.md', {}, { beforeSubmit: () => { planned = performance.now(); setWorker('stopped'); } });
  const t1 = performance.now();
  moved(o, 500);
  setWorker('running');
  const t2 = performance.now();
  assert.equal(indexStep(hub), 'ok');
  const t3 = performance.now();
  const request = JSON.stringify(sync.outcome(hub, 'm1').request);
  assert.equal(generation(), 2);
  assert.deepEqual(receipts(), ['m1']);
  assert.equal(atlas(hub)['Many/N123.md'], 'note 123 links [[Core]] here\n');
  assert.equal(atlas(hub)['Many/Dense.md'].split('\n')[7], '7 [c](../Hub/Core.md#Top) [[Core|label 7]]');
  assert.equal(coherent(hub).position, 2);
  console.log(`  MEASURE notes=302 links=500 edits=301 commits=1 receipts=1 wait+plan_ms=${Math.round(planned - t0)} submit_ms=${Math.round(t1 - planned)} index_apply_ms=${Math.round(t3 - t2)} receipt_request_bytes=${request.length}`);
  ok('300 inbound notes + one dense note (500 links) repaired in one batch, one commit, one receipt');
});

// ---------- interface boundary ----------

// Review N8: without the private socket the Sync prototype would run psql through `docker exec`; stubs record any call.
group('no-socket-refused', () => {
  const stub = fs.mkdtempSync(path.join(os.tmpdir(), 'container-stub-'));
  const marker = path.join(stub, 'called');
  for (const cli of ['docker', 'podman']) fs.writeFileSync(path.join(stub, cli), `#!/bin/sh\necho "${cli} $*" >> '${marker}'\nexit 1\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${stub}:${path.dirname(process.execPath)}` };
  delete env.SYNC_PROTOTYPE_PGHOST;
  try {
    for (const args of [['scenarios.mjs', 'file-rename'], ['try-it.mjs'],
      ['notes-move.mjs', '--worker', 'move', stub, '{"op":"m1","from":"A.md","to":"B.md"}'], ['property.mjs', '--worker', 'managed', '0', '1']]) {
      const r = spawnSync(process.execPath, args, { cwd: here, env, input: 'quit\n', encoding: 'utf8', timeout: 60000 });
      const called = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : '';
      assert.equal(called, '', `${args[0]} reached a container CLI: ${called}`);
      assert.notEqual(r.status, 0);
      assert.match(r.stdout + r.stderr, /SYNC_PROTOTYPE_PGHOST/);
      ok(`${args.join(' ')} without SYNC_PROTOTYPE_PGHOST refuses before any SQL (no docker/podman call)`);
    }
  } finally { fs.rmSync(stub, { recursive: true, force: true }); }
});

group('interface-boundary', () => {
  const src = (f) => fs.readFileSync(path.join(here, f), 'utf8');
  const notes = src('notes-move.mjs') + src('links.mjs');
  for (const forbidden of ['directory_state', 'directory_revisions', 'FROM receipts', "'objects'", 'directory-safety', 'scan-fallback', 'subtree-lifecycle', 'harness.mjs']) {
    assert(!notes.includes(forbidden), `Notes code references ${forbidden}`);
  }
  assert.deepEqual([...src('links.mjs').matchAll(/^import .*$/gm)], []);
  const syncSide = src('sync-batch.mjs');
  assert(!/links\.mjs|notes-move\.mjs|parse\(|\[\[/.test(syncSide), 'Sync side must not parse Markdown or import Notes');
  ok('Notes reaches Sync only through sync-batch.mjs; links.mjs is pure; sync-batch.mjs has no Markdown parsing or Notes import');
});

const name = process.argv[2];
if (name === '--list') console.log(Object.keys(groups).join('\n'));
else if (!groups[name]) { console.error(`unknown group ${name}`); process.exitCode = 2; } else {
  hub = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-move-hub-'));
  console.log(`# ${name} node=${process.version} ${sql('SELECT version();').split(' on ')[0]} fsync=${sql('SHOW fsync;')} mutant=${process.env.NOTES_MOVE_MUTANT ?? ''}`);
  try {
    await groups[name]();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.log(`FAIL ${name}: ${error.stack}`);
    process.exitCode = 1;
  } finally {
    dropSchemas();
    fs.rmSync(hub, { recursive: true, force: true });
  }
}
