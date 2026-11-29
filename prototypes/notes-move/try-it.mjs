// THROWAWAY terminal loop for the owner (issue 34). Started by ./try-it.sh, which owns the private Postgres.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as readline from 'node:readline/promises';
import * as sync from './sync-batch.mjs';
import { move, retarget, dismiss, suggestions, describe, indexStep, indexStatus, setWorker, rebuild, linksOf, saveNote } from './notes-move.mjs';
import { seed } from './harness.mjs';

const hub = fs.mkdtempSync(path.join(os.tmpdir(), 'try-it-hub-'));
seed(hub, {
  'Projects/Garden.md': '---\ntopics: ["[[Gardening]]"]\n---\n# Garden plan\n\nStart the [[Seeds]] in March. See [tomato notes](../Notes/Tomatoes.md#Varieties).\n\nPhoto: ![bed](../Assets/bed.svg)\n',
  'Notes/Seeds.md': '# Seeds\n\n## Storage\nKeep them dry. Used by [[Garden]].\n',
  'Notes/Tomatoes.md': '# Tomatoes\n\n## Varieties\nRoma, cherry. Seed storage: [[Seeds#Storage|how to store seeds]].\nBack to the [plan](../Projects/Garden.md).\n',
  'Topics/Gardening.md': '# Gardening\nNotes: [[Seeds]], [[Tomatoes]], [[Garden]], [seed notes](../Notes/Seeds.md). Not a link: `[[Seeds]]`.\n',
  'Assets/bed.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
}, ['Archive']);

const help = `Commands:
  ls                          list the Atlas (accepted state from Sync)
  cat <note>                  show a note's accepted bytes
  links <note>                show each link and what it resolves to (from the index)
  mv <from> <to> [--no-repair]  move/rename through OS (Notes plans + one Sync batch)
  edit <note>                 change a note ($EDITOR, or type lines and end with a single ".")
  external-mv <from> <to>     simulate another device's file manager move (no OS involvement)
  suggestions                 list pending suggestions for external moves: each recorded link (it pointed at the
                              file, or was inside it, when it moved), what it names now, and what retarget would do
  retarget [n]                confirm suggestion n, or with no n every suggestion the last "suggestions" showed, in ONE
                              batch: rewrites only recorded links in notes unchanged since the move; lists the rest
  dismiss <n>                 drop suggestion n without changing any note
  index stop|start|status     control the link index worker
  index rebuild [--confirm]   rebuild the index from a snapshot; it forgets pending suggestions, so it asks first
  quit
Paths are Atlas paths like Notes/Seeds.md. Folder and file names for moves: letters, digits, . _ - only (Sync prototype rule).`;

let counter = 0;
let shownAt = null; // index position of the last `suggestions`; `retarget` with no n confirms only what it showed
const op = () => `op-${Date.now().toString(36)}-${++counter}`;
const status = () => { const s = indexStatus(); return `[index ${s.state} at ${s.position ?? '-'}; Atlas at ${s.observedHead}]`; };
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
const ask = async (prompt) => { process.stdout.write(prompt); const next = await lines.next(); return next.done ? null : next.value; };

console.log('PROTOTYPE (throwaway) — safe Notes move and link repair, issue #34. Private scratch database; nothing real is touched.');
console.log(help);
for (;;) {
  const line = await ask(`\n${status()}\n> `);
  if (line === null) break;
  const [cmd, ...args] = line.trim().split(/\s+/);
  try {
    if (!cmd) continue;
    if (cmd === 'quit' || cmd === 'exit') break;
    else if (cmd === 'help') console.log(help);
    else if (cmd === 'ls') for (const r of sync.accepted().rows.sort((a, b) => (a.path < b.path ? -1 : 1))) console.log(`  ${r.path}${r.kind === 'dir' ? '/' : ''}`);
    else if (cmd === 'cat') { const r = sync.read(hub, args[0]); console.log(r ? r.body : 'No such file.'); }
    else if (cmd === 'links') {
      const r = linksOf(args[0]);
      if (r.kind !== 'ok') console.log(r.kind === 'missing' ? 'No such note in the index.' : `Index unavailable (${r.index.state}).`);
      else {
        console.log(`  (index position ${r.position}; frontmatter ${r.frontmatter})`);
        for (const l of r.links) console.log(`  ${l.text}  ->  ${l.result}${l.unsupported ? ` (${l.unsupported}, not supported)` : ''}${l.origin !== 'body' ? ` [${l.origin}]` : ''}`);
      }
    } else if (cmd === 'mv') {
      const noRepair = args.includes('--no-repair');
      const [from, to] = args.filter((a) => a !== '--no-repair');
      const id = op();
      console.log(`  operation id ${id}`);
      console.log(describe(move(hub, { op: id, from, to, noRepair })));
    } else if (cmd === 'edit') {
      const r = sync.read(hub, args[0]);
      if (!r) { console.log('No such file.'); continue; }
      let body;
      if (process.env.EDITOR && process.stdin.isTTY) {
        const file = path.join(os.tmpdir(), `edit-${path.basename(args[0])}`);
        fs.writeFileSync(file, r.body);
        spawnSync(process.env.EDITOR, [file], { stdio: 'inherit' });
        body = fs.readFileSync(file, 'utf8');
        fs.rmSync(file);
      } else {
        console.log('Type the new full text; end with a line containing only "."');
        const typed = [];
        for (let l = await ask(''); l !== null && l !== '.'; l = await ask('')) typed.push(l);
        body = `${typed.join('\n')}\n`;
      }
      const result = saveNote(hub, op(), args[0], r.content, body);
      console.log(result.kind === 'saved' ? `Saved ${args[0]}.` : `Not saved: ${result.reason} (it changed meanwhile; your text was kept as a Sync conflict).`);
    } else if (cmd === 'external-mv') {
      const result = sync.external(hub, op(), [{ kind: 'move', path: args[0], to: args[1] }]);
      indexStep(hub);
      console.log(result.kind === 'accepted'
        ? `Another device moved ${args[0]} -> ${args[1]}. Sync recorded a removal plus a NEW file (it never claims a rename). Links were not repaired; see "suggestions".`
        : `The other device's change was not accepted: ${result.reason}.`);
    } else if (cmd === 'suggestions') {
      const shown = suggestions(hub), list = shown.pending;
      shownAt = shown.position;
      if (!list.length) console.log('No suggestions.');
      list.forEach((s, i) => {
        console.log(`  ${i + 1}. ${s.from} was replaced by identical ${s.to} in one change (Atlas position ${s.position}). Recorded links:`);
        for (const r of s.recorded) console.log(`       ${r.note}: ${r.link}  ->  now ${r.now}`);
        console.log(`     retarget ${i + 1} would rewrite: ${s.rewrite.map((r) => `${r.note}: ${r.link}`).join('; ') || 'nothing'}`);
        for (const r of s.review) console.log(`     listed for review, not rewritten: ${r.note}: ${r.link} (${r.reason})`);
      });
    } else if (cmd === 'retarget' || cmd === 'dismiss') {
      const s = args[0] === undefined ? null : suggestions(hub).pending[Number(args[0]) - 1];
      if (args[0] !== undefined && !s) { console.log('No such suggestion.'); continue; }
      if (cmd === 'dismiss') {
        const d = s ? dismiss(hub, { from: s.from, to: s.to }) : { kind: 'not-dismissed' };
        console.log(d.kind === 'dismissed' ? `Dismissed the suggestion for ${d.from} → ${d.to}. No note was changed.` : 'Usage: dismiss <n>.');
        continue;
      }
      if (!s && shownAt === null) { console.log('Not retargeted: run "suggestions" first; retarget with no n confirms only the suggestions it showed.'); continue; }
      const id = op();
      console.log(`  operation id ${id}${s ? '' : `; confirming the suggestions shown at index position ${shownAt}`}`);
      console.log(describe(retarget(hub, s ? { op: id, from: s.from, to: s.to } : { op: id, position: shownAt })));
    } else if (cmd === 'index') {
      if (args[0] === 'rebuild') {
        const r = rebuild(hub, `rebuilt-${++counter}`, { confirm: args[1] === '--confirm' });
        const names = (list) => list.map((p) => `${p.from} → ${p.to}`).join('; ');
        if (r.kind === 'confirm-needed') {
          console.log(`Not rebuilt. A rebuild forgets these pending suggestions: ${names(r.pending)}. Their broken links stay broken and links an outside move silently switched to another same-named file stay switched, with no reminder. Run "index rebuild --confirm" to proceed.`);
        } else console.log(`Rebuilt the index.${r.forgotten.length ? ` Forgotten suggestions: ${names(r.forgotten)}.` : ''}`);
        continue;
      }
      if (args[0] === 'stop') setWorker('stopped');
      if (args[0] === 'start') { setWorker('running'); indexStep(hub); }
      console.log(JSON.stringify(indexStatus()));
    } else console.log('Unknown command. Type help.');
  } catch (error) {
    console.log(`Error: ${error.message.split('\n')[0]}`);
  }
}
rl.close();
fs.rmSync(hub, { recursive: true, force: true });
console.log('Bye. Scratch data removed.');
