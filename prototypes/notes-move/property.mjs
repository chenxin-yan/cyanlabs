// THROWAWAY seeded randomised convergence test for issue 34 (owner's convergence check, Q65).
// Small synthetic vaults using only link forms this prototype's parser recognises; random sequences of managed moves,
// outside moves, edits, creations, deletions, retargets and dismissals through the real Notes runtime and Sync batch.
// After every step it asserts:
//   P1 after a managed move, every link that named a file before names the same file identity afterwards, or is listed;
//   P2 a managed move changes no byte outside link destination spans;
//   P3 a retarget changes only recorded spans in notes at their recorded revision;
//   P4 after a retarget every recorded link is rewritten, already correct or listed; "All" only when nothing is listed;
//   P5 (Q60) a Markdown link that was file-relative-correct before a managed move still is, to the same file, or is listed;
//   P6 (Q65 rule 2) after a retarget, no link a pending suggestion claimed before it was rewritten to a file other than its
//      target, whether or not that suggestion is still pending afterwards;
//   P7 (Q65 rule 3) a managed move never rewrites a link a pending suggestion claims;
//   P8 (G11) a retarget at position p rewrites no link to a file that entered through a pairing recorded after p, and changes
//      the state of no suggestion recorded after p.
// Usage, inside the pinned nix shell, from this directory:
//   node property.mjs [--managed N] [--outside N] [--seed S] [--workers W]
//       parent: W worker processes per kind, each with its own private Postgres from pg.sh (unix socket, /tmp/os-notes-move-*)
//   node property.mjs --worker <managed|outside> <index> <workers> [count] [seed]   one worker (needs SYNC_PROTOTYPE_PGHOST)
//   node property.mjs --replay <managed|outside> <sequence> [seed]                 one sequence, verbose (needs SYNC_PROTOTYPE_PGHOST)
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse, target, fileRelative, reaches, isNote, dirOf, baseOf, key } from './links.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SEED = 34065;
const CHAIN_SHARE = 0.3; // share of outside sequences that start with review B1's chain (see stepper)
const STALE_SHARE = 0.2; // share of no-argument retargets that take the position of an earlier `suggestions` call (fourth review N4)
const argv = process.argv.slice(2);

// ---------- deterministic generation ----------

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seedOf = (seed, kind, i) => (Math.imul(seed, 1000003) + (kind === 'managed' ? 0 : 500009) + Math.imul(i, 7919)) >>> 0;
const int = (r, n) => Math.floor(r() * n);
const pick = (r, list) => list[int(r, list.length)];
const join = (dir, name) => (dir ? `${dir}/${name}` : name);
const stemOf = (p) => (isNote(p) ? p.slice(0, -3) : p);
function relative(fromDir, to) {
  const a = fromDir ? fromDir.split('/') : [];
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}
const FOLDERS = ['A', 'B', 'A/Sub', 'C', 'B/Deep'];
const NAMES = ['Target', 'Note', 'Index', 'Sib', 'Topic'];

// One link from `source` to existing file `t`, in a form this prototype's parser recognises.
function link(r, source, t) {
  const base = baseOf(t), rel = relative(dirOf(source), t);
  const short = stemOf(base), full = stemOf(t);
  const strict = rel.startsWith('../') ? rel : `./${rel}`;
  const forms = [
    () => `[[${short}]]`, () => `[[${short}|label]]`, () => `[[${short}#H]]`, () => `![[${short}]]`, () => `[[${full}]]`,
    () => `[[${stemOf(strict)}]]`, () => `[l](${rel})`, () => `[l](${strict})`, () => `[l](${base})`, () => `[l](/${t})`,
    () => `[l](${rel}#H)`, () => `![i](${rel})`, () => (rel.startsWith('../') ? `[l](${rel})` : `[l](Sub/../${rel})`), () => '[[Missing]]',
  ];
  return pick(r, forms)();
}
function noteBody(r, source, list) {
  const lines = [];
  const notes = list.filter(isNote);
  if (r() < 0.3 && notes.length) lines.push('---', `topics: ["[[${stemOf(baseOf(pick(r, notes)))}]]", "[[${stemOf(pick(r, notes))}]]"]`, '---');
  lines.push(`# ${baseOf(source)}`, '', '## H');
  for (let k = 0, n = 1 + int(r, 4); k < n; k++) lines.push(`line ${k} ${link(r, source, pick(r, list))} text`);
  return `${lines.join('\n')}\n`;
}
function vault(r) {
  const dirs = FOLDERS.filter(() => r() < 0.7);
  const places = ['', ...dirs];
  const paths = new Set();
  for (const count = Math.min(4 + int(r, 5), places.length * NAMES.length); paths.size < count;) paths.add(join(pick(r, places), `${pick(r, NAMES)}.md`));
  if (r() < 0.6) paths.add(join(pick(r, places), 'pic.svg'));
  const list = [...paths];
  const files = Object.fromEntries(list.map((p) => [p, isNote(p) ? noteBody(r, p, list) : '<svg/>\n']));
  // Two notes with equal non-empty bytes: an outside move of either is not paired (Q57), and pairing must stay unique.
  const notes = list.filter(isNote);
  if (r() < 0.25 && notes.length > 1) files[pick(r, notes.filter((p) => p !== notes[0]))] = files[notes[0]];
  return { files, dirs };
}

// ---------- one sequence ----------

async function runtime() {
  const rt = await import('./notes-move.mjs');
  const sync = await import('./sync-batch.mjs');
  const harness = await import('./harness.mjs');
  return { rt, sync, harness };
}
class PropertyFailure extends Error {
  constructor(property, message) { super(`${property}: ${message}`); this.property = property; }
}
const check = (property, condition, message) => { if (!condition) throw new PropertyFailure(property, message()); };
const same = (a, b) => { try { assert.deepEqual(a, b); return true; } catch { return false; } };
const free = (files, folders, p) => !files.some((f) => key(f.path) === key(p)) && !folders.some((d) => key(d) === key(p));

// Follow outside-move pairings in the raw records (oracle copy of the runtime rule, supervisor default G3).
function follow(pairs, id, revision, usable) {
  let current = true;
  for (let s = pairs.get(id); s; s = pairs.get(id)) {
    if (s.state === 'dismissed') return { stop: 'removed' };
    if (!usable(s)) return { stop: 'pending' };
    current = current && revision === s.removed_revision;
    id = s.created;
    revision = s.created_revision;
  }
  return { id, revision, current };
}
// The after body must equal the before body with only [start, end) spans replaced (no newline in a replacement).
function spansOnly(before, after, spans) {
  const sorted = [...spans].sort((a, b) => a.start - b.start).filter((s, i, all) => i === 0 || s.start >= all[i - 1].end);
  const segments = [];
  let at = 0;
  for (const s of sorted) { segments.push(before.slice(at, s.start)); at = s.end; }
  segments.push(before.slice(at));
  // Set of positions where the next fixed segment may start (a regex with lazy groups backtracks exponentially).
  if (!after.startsWith(segments[0])) return false;
  let ends = new Set([segments[0].length]);
  for (const segment of segments.slice(1)) {
    const next = new Set();
    for (const p of ends) {
      for (let q = p; q <= after.length; q++) {
        if (after.startsWith(segment, q)) next.add(q + segment.length);
        if (after[q] === '\n') break;
      }
    }
    if (!next.size) return false;
    ends = next;
  }
  return ends.has(after.length);
}
assert(spansOnly('a [x](T.md) b\n[y](T.md)', 'a [x](../G.md) b\n[y](G.md)', [{ start: 6, end: 10 }, { start: 18, end: 22 }]));
assert(!spansOnly('a [x](T.md) b\nc', 'a [x](G.md) B\nc', [{ start: 6, end: 10 }]));
assert(!spansOnly('a [x](T.md)\nc', 'a [x](G\n.md)\nc', [{ start: 6, end: 10 }]));
const listed = (o, note, text) => o.review.some((x) => x.note === note && x.link === text);
// Links a pending suggestion claims, as the runtime's pins() defines them (Q65 rules 2 and 3): for each recorded link
// that does not name its target yet, the exact span while its note is at the recorded revision, otherwise every link in
// the note with the recorded spelling (supervisor default G4). Read from the raw records (oracle copy).
function claims(files, rows) {
  const pairs = new Map(rows.map((x) => [x.removed, x]));
  const byId = new Map(files.map((f) => [f.id, f]));
  const list = files.map((f) => ({ id: f.id, path: f.path }));
  const out = [];
  for (const s of rows.filter((x) => x.state === null)) {
    for (const l of s.links) {
      const n = follow(pairs, l.note, l.revision, () => true);
      const note = n.id === undefined ? null : byId.get(n.id);
      if (!note) continue;
      const t = follow(pairs, l.target, null, () => true);
      const goal = t.id !== undefined && byId.has(t.id) ? t.id : null;
      const current = n.current && note.content === n.revision;
      const links = parse(note.body).links;
      for (const m of links.filter((x) => x.spelling === l.spelling && (!current || x.start === l.start))) {
        if (goal === null || !reaches(m, note.path, list, goal, l.relative)) {
          out.push({ suggestion: s.created, from: s.removed_path, note: note.id, index: links.indexOf(m), spelling: m.spelling, text: m.text, goal, current });
        }
      }
    }
  }
  return out;
}

function stepper(env, kind, r, counts, log, directed = false) {
  const { rt, sync, harness, hub } = env;
  let k = 0;
  const state = () => ({ files: harness.entries(hub), folders: harness.folders() });
  const ids = (files) => files.map((f) => ({ id: f.id, path: f.path }));
  const count = (name) => { counts[name] = (counts[name] ?? 0) + 1; };
  // Directed outside sequences start with review B1's chain: an outside move that silently switches a link to another
  // same-named file; a change of that note (an edit, or a managed move that rewrites another link in it); an outside
  // move of the file the link switched to; a retarget.
  let chain = directed ? { stage: 0 } : null;
  if (directed) count('chain-directed');
  // Outside sequences read `suggestions` before every step. A no-argument retarget takes the position of a random earlier
  // call, with at least one other step in between, instead of the fresh one (STALE_SHARE).
  const calls = [];
  const noArgument = (shown, tag) => {
    count('retarget-no-argument');
    const earlier = calls.filter((c) => c.tag < tag - 1);
    const stale = earlier.length > 0 && r() < STALE_SHARE;
    if (stale) count('retarget-stale-position');
    return { op: 'retarget', position: stale ? pick(r, earlier).position : shown.position };
  };
  const renamed = (p, prefix, tag) => join(dirOf(p), `${prefix}${tag}${isNote(p) ? '.md' : '.svg'}`);
  function chainStep(files, tag) {
    const byId = new Map(files.map((f) => [f.id, f]));
    const list = ids(files);
    if (chain.stage === 0) {
      const options = [];
      for (const n of files.filter((f) => isNote(f.path))) {
        for (const l of parse(n.body).links) {
          const was = l.spelling === '' ? null : target(l, n.path, list);
          if (was?.kind !== 'file' || was.id === n.id) continue;
          const to = renamed(was.path, 'R', tag);
          const now = target(l, n.path, list.map((f) => (f.id === was.id ? { id: 'moved', path: to } : f)));
          if (now.kind === 'file' && now.id !== 'moved' && now.id !== n.id) options.push({ note: n.id, from: was.path, to, switched: now.id });
        }
      }
      if (!options.length) return null;
      const c = pick(r, options);
      Object.assign(chain, { stage: 1, note: c.note, switched: c.switched });
      count('chain-switch');
      return { op: 'outside', mkdir: [], moves: [[c.from, c.to]] };
    }
    const note = byId.get(chain.note), switched = byId.get(chain.switched);
    if (!note || !switched) return null;
    if (chain.stage === 1) {
      chain.stage = 2;
      const others = parse(note.body).links.map((l) => (l.spelling === '' ? null : target(l, note.path, list)))
        .filter((t) => t?.kind === 'file' && t.id !== note.id && t.id !== switched.id);
      if (others.length && r() < 0.5) {
        count('chain-change-managed');
        const other = pick(r, others);
        return { op: 'move', from: other.path, to: renamed(other.path, 'M', tag) };
      }
      count('chain-change-edit');
      return { op: 'edit', path: note.path, body: `${note.body}chain edit ${tag}\n` };
    }
    if (chain.stage === 2) {
      chain.stage = 3;
      chain.from = switched.path;
      count('chain-switched-moved');
      return { op: 'outside', mkdir: [], moves: [[switched.path, renamed(switched.path, 'S', tag)]] };
    }
    return null;
  }

  function generate() {
    const { files, folders } = state();
    const places = ['', ...folders];
    const tag = ++k;
    const shown = kind === 'outside' ? rt.suggestions(hub) : null;
    if (shown) calls.push({ position: shown.position, tag });
    if (chain?.stage === 3) {
      const from = chain.from;
      chain = null;
      count('chain-retarget');
      const s = shown.pending.find((x) => x.from === from);
      return s && r() < 0.5 ? { op: 'retarget', from: s.from, to: s.to } : noArgument(shown, tag);
    }
    if (chain) {
      const step = chainStep(files, tag);
      if (step) return step;
      chain = null;
    }
    const roll = r();
    const weights = kind === 'managed'
      ? [['move', 0.6], ['edit', 0.15], ['create', 0.1], ['delete', 0.07], ['outside', 0.08]]
      : [['outside', 0.3], ['move', 0.15], ['edit', 0.15], ['create', 0.08], ['delete', 0.06], ['retarget', 0.18], ['dismiss', 0.08]];
    let op = weights[weights.length - 1][0];
    for (let acc = 0, w = 0; w < weights.length; w++) { acc += weights[w][1]; if (roll < acc) { op = weights[w][0]; break; } }
    const notes = files.filter((f) => isNote(f.path));
    const name = (p, prefix) => (isNote(p) ? `${prefix}${tag}.md` : `${prefix}${tag}.svg`);
    if (op === 'move' && files.length) {
      if (r() < 0.3 && folders.length) {
        const from = pick(r, folders);
        const parent = pick(r, places);
        return { op: 'move', from, to: join(parent, r() < 0.5 ? baseOf(from) : `F${tag}`) };
      }
      const from = pick(r, files).path;
      return { op: 'move', from, to: join(pick(r, places), r() < 0.5 ? baseOf(from) : name(from, 'M')) };
    }
    if (op === 'outside' && files.length) {
      const roll2 = r();
      if (roll2 > 0.8 && files.length > 1) {
        // Onto a path another file vacates in the same change: b moves away (or onto a's path, a swap) and a takes b's path.
        const a = pick(r, files), b = pick(r, files.filter((f) => f.id !== a.id));
        const away = r() < 0.5 ? a.path : renamed(b.path, 'V', tag);
        if (away !== a.path && !free(files, folders, away)) return { op: 'skip' };
        count(away === a.path ? 'outside-swap' : 'outside-onto-vacated');
        return { op: 'outside', mkdir: [], moves: [[a.path, b.path], [b.path, away]], vacate: true };
      }
      if (roll2 < 0.2 && folders.length) {
        const from = pick(r, folders);
        const to = join(pick(r, places.filter((p) => p !== from && !p.startsWith(`${from}/`))), `G${tag}`);
        if (!free(files, folders, to)) return { op: 'skip' };
        const under = (p) => p.startsWith(`${from}/`);
        const mkdir = [to, ...folders.filter(under).map((d) => to + d.slice(from.length))];
        return { op: 'outside', mkdir, moves: files.filter((f) => under(f.path)).map((f) => [f.path, to + f.path.slice(from.length)]) };
      }
      const moves = [];
      for (const f of [pick(r, files), ...(roll2 < 0.4 ? [pick(r, files)] : [])]) {
        if (moves.some(([a]) => a === f.path)) continue;
        const to = join(pick(r, places), r() < 0.5 ? baseOf(f.path) : name(f.path, `X${moves.length}-`));
        if (free(files, folders, to) && !moves.some(([, b]) => key(b) === key(to))) moves.push([f.path, to]);
      }
      return moves.length ? { op: 'outside', mkdir: [], moves } : { op: 'skip' };
    }
    if (op === 'edit' && notes.length) {
      const n = pick(r, notes);
      const body = parse(n.body).links.filter((l) => l.origin === 'body');
      if (body.length && r() < 0.5) {
        // Delete a link, or respell it as a fresh link to a random file (the recorded spelling is then gone).
        const l = pick(r, body);
        const at = n.body.lastIndexOf(l.text, l.start);
        if (at >= 0 && at + l.text.length >= l.end) {
          const respell = r() < 0.5;
          count(respell ? 'edit-respell-link' : 'edit-delete-link');
          return { op: 'edit', path: n.path, body: n.body.slice(0, at) + (respell ? link(r, n.path, pick(r, files).path) : '') + n.body.slice(at + l.text.length) };
        }
      }
      const line = `edit ${tag} ${link(r, n.path, pick(r, files).path)}`;
      count('edit-add-line');
      return { op: 'edit', path: n.path, body: r() < 0.5 ? `${n.body}${line}\n` : `${line}\n${n.body}` };
    }
    if (op === 'create') {
      const p = join(pick(r, places), r() < 0.5 ? `${pick(r, NAMES)}.md` : `N${tag}.md`);
      if (!free(files, folders, p)) return { op: 'skip' };
      return { op: 'create', path: p, body: noteBody(r, p, [...files.map((f) => f.path), p]) };
    }
    if (op === 'delete' && files.length) return { op: 'delete', path: pick(r, files).path };
    if (op === 'retarget' || op === 'dismiss') {
      const list = shown.pending;
      if (op === 'retarget' && (!list.length || r() < 0.5)) return noArgument(shown, tag);
      if (!list.length) return { op: 'skip' };
      const s = pick(r, list);
      return { op, from: s.from, to: s.to };
    }
    return { op: 'skip' };
  }

  // Apply one concrete step and assert the properties it is subject to.
  function apply(step, n) {
    const id = `p${n}`;
    const before = state();
    const exists = (p) => before.files.some((f) => f.path === p) || before.folders.includes(p);
    counts[step.op] = (counts[step.op] ?? 0) + 1;
    if (step.op === 'skip') return;
    if (step.op === 'edit' || step.op === 'delete' || step.op === 'create' || step.op === 'outside') {
      const fileAt = (p) => before.files.find((f) => f.path === p);
      // vacate: every source is removed before any destination is created, so a destination may be a source's path.
      const list = step.op !== 'outside' ? [{ kind: step.op, path: step.path, body: step.body }]
        : step.vacate ? [...step.moves.map(([p]) => ({ kind: 'delete', path: p })), ...step.moves.map(([p, to]) => ({ kind: 'create', path: to, body: fileAt(p)?.body }))]
          : [...step.mkdir.map((p) => ({ kind: 'mkdir', path: p })), ...step.moves.map(([p, to]) => ({ kind: 'move', path: p, to }))];
      const vacated = (to) => step.vacate && step.moves.some(([p]) => key(p) === key(to));
      const valid = step.op === 'create' ? free(before.files, before.folders, step.path)
        : step.op === 'outside' ? step.moves.every(([p, to]) => (step.vacate ? fileAt(p) : exists(p)) && (free(before.files, before.folders, to) || vacated(to)))
          && step.mkdir.every((p) => free(before.files, before.folders, p))
          : before.files.some((f) => f.path === step.path);
      if (!valid) { counts.invalid = (counts.invalid ?? 0) + 1; return; }
      const result = sync.external(hub, id, list);
      rt.indexStep(hub);
      log(`  ${step.op} ${JSON.stringify(step.moves ?? step.path)} -> ${result.kind}`);
      return;
    }
    if (step.op === 'dismiss') {
      const o = rt.dismiss(hub, { from: step.from, to: step.to });
      log(`  dismiss ${step.from} -> ${o.kind}`);
      assert.deepEqual(harness.entries(hub), before.files, 'dismiss changed a file');
      return;
    }
    if (step.op === 'move') return managed(step, id, before);
    return retargeted(step, id, before);
  }

  function managed(step, id, before) {
    const claimed = claims(before.files, harness.records());
    const o = rt.move(hub, { op: id, from: step.from, to: step.to });
    log(`  move ${step.from} -> ${step.to}: ${rt.describe(o).split('\n')[0]}`);
    const after = state();
    if (o.kind !== 'moved') {
      assert.deepEqual(after.files, before.files, `${o.kind} changed files`);
      return;
    }
    counts.moved = (counts.moved ?? 0) + 1;
    for (const x of o.review) counts[`move-listed ${x.reason}`] = (counts[`move-listed ${x.reason}`] ?? 0) + 1;
    const a = new Map(after.files.map((f) => [f.id, f]));
    const filesBefore = ids(before.files), filesAfter = ids(after.files);
    for (const f of before.files) {
      const g = a.get(f.id);
      check('P2', g, () => `${f.path} disappeared in a managed move`);
      if (!isNote(f.path)) { check('P2', g.body === f.body, () => `asset ${f.path} changed`); continue; }
      const links = parse(f.body).links;
      if (g.body !== f.body) {
        counts.P2 = (counts.P2 ?? 0) + 1;
        check('P2', spansOnly(f.body, g.body, links), () => `${f.path} changed outside link destination spans:\n${JSON.stringify(f.body)}\n${JSON.stringify(g.body)}`);
      }
      const now = parse(g.body).links;
      check('P2', now.length === links.length, () => `${g.path}: link count changed`);
      links.forEach((l, i) => {
        if (l.spelling === '') return;
        const was = target(l, f.path, filesBefore);
        if (was.kind !== 'file') return;
        counts.P1 = (counts.P1 ?? 0) + 1;
        const m = now[i];
        const is = target(m, g.path, filesAfter);
        check('P1', (is.kind === 'file' && is.id === was.id) || listed(o, g.path, l.text),
          () => `${f.path} ${l.text} named ${was.path}; after the move ${g.path} ${m.text} names ${is.path ?? is.kind}, not listed`);
        const rel = fileRelative(l, f.path, filesBefore);
        if (l.syntax === 'md' && rel === was.id) {
          counts.P5 = (counts.P5 ?? 0) + 1;
          check('P5', fileRelative(m, g.path, filesAfter) === was.id || listed(o, g.path, l.text),
            () => `${f.path} ${l.text} was a correct file-relative path to ${was.path}; after the move ${g.path} ${m.text} is not, and not listed`);
        }
      });
    }
    for (const c of claimed) {
      count('P7');
      if (!c.current) count('P7-changed-note');
      const g = a.get(c.note);
      const m = parse(g.body).links[c.index];
      check('P7', m?.spelling === c.spelling, () => `${g.path}: the managed move rewrote ${c.text}, claimed by the pending suggestion for ${c.from}, to ${m?.text}`);
    }
  }

  function retargeted(step, id, before) {
    const rows = harness.records();
    const pairs = new Map(rows.map((x) => [x.removed, x]));
    const byId = new Map(before.files.map((f) => [f.id, f]));
    const toOf = (s) => byId.get(follow(pairs, s.created, null, () => true).id)?.path ?? s.created_path;
    const pending = rows.filter((s) => s.state === null);
    const claimed = claims(before.files, rows);
    // With no argument, only suggestions recorded at or before the position the step was shown (review L1).
    const batch = step.from === undefined ? pending.filter((s) => s.position <= step.position)
      : pending.filter((s) => s.removed_path === step.from && toOf(s) === step.to);
    const indexAt = rt.indexStatus().position;
    if (step.from === undefined && step.position < indexAt) count('retarget-position-behind-index');
    const o = rt.retarget(hub, step.from === undefined ? { op: id, position: step.position } : { op: id, from: step.from, to: step.to });
    log(`  retarget ${step.from ?? 'all'}: ${rt.describe(o).split('\n')[0]}`);
    const after = state();
    // A position above the index was never shown (fourth review N3). The generator never makes one; a shrunk replay can.
    if (step.from === undefined && step.position > indexAt) {
      count('retarget-position-above-index');
      check('above-index', o.kind === 'rejected' && o.reason === 'invalid-input', () => `retarget at position ${step.position}, above the index position ${indexAt}, answered ${rt.describe(o)}`);
      check('above-index', same(after.files, before.files) && same(harness.records(), rows), () => `retarget at position ${step.position}, above the index position ${indexAt}, changed a file or a suggestion`);
      return;
    }
    if (o.kind !== 'retargeted') {
      check('P4', !batch.length, () => `retarget refused (${o.reason}) with ${batch.length} pending suggestions in the batch`);
      assert.deepEqual(after.files, before.files, `${o.kind} changed files`);
      return;
    }
    counts.retargeted = (counts.retargeted ?? 0) + 1;
    counts['retarget-repaired'] = (counts['retarget-repaired'] ?? 0) + o.repaired;
    for (const x of o.review) counts[`retarget-listed ${x.reason}`] = (counts[`retarget-listed ${x.reason}`] ?? 0) + 1;
    check('P4', !o.review.length || !/All/.test(rt.describe(o)), () => `"All" printed while ${o.review.length} links are listed`);
    const inBatch = new Set(batch.map((s) => s.created));
    const usable = (s) => s.state === 'resolved' || inBatch.has(s.created);
    const files = ids(after.files);
    const a = new Map(after.files.map((f) => [f.id, f]));
    const spans = new Map(); // note id -> recorded spans at its recorded revision
    // Link indexes whose destination this retarget wrote. The spelling rule is only a proxy for "the recorded link is still
    // there"; a span the batch just wrote is not an older recorded link, so the spelling rule does not match it (F2).
    const wrote = (later) => {
      const was = parse(byId.get(later.id).body).links, now = parse(later.body).links;
      return new Set(now.length === was.length ? now.flatMap((m, i) => (m.spelling !== was[i].spelling ? [i] : [])) : []);
    };
    for (const s of batch) {
      for (const l of s.links) {
        counts.P4 = (counts.P4 ?? 0) + 1;
        const n = follow(pairs, l.note, l.revision, () => true);
        const note = n.id === undefined ? null : byId.get(n.id);
        const t = follow(pairs, l.target, null, () => true);
        const goal = t.id === undefined ? null : a.get(t.id);
        if (!note) { check('P4', listed(o, l.path, l.text), () => `${l.path} ${l.text}: note gone, not listed`); continue; }
        const current = n.current && note.content === n.revision;
        const later = a.get(note.id);
        const ok = (m) => goal && reaches(m, later.path, files, goal.id, l.relative);
        if (current) {
          const nb = follow(pairs, l.note, l.revision, usable), tb = follow(pairs, l.target, null, usable);
          if (!nb.stop && !tb.stop) {
            if (!spans.has(note.id)) spans.set(note.id, []);
            spans.get(note.id).push({ start: l.start, end: l.end });
          }
          const k0 = parse(note.body).links.findIndex((m) => m.start === l.start && m.spelling === l.spelling);
          check('P4', k0 >= 0, () => `${note.path}: recorded link ${l.text} not at its span although the note is at its recorded revision`);
          const m = parse(later.body).links[k0];
          check('P4', ok(m) || listed(o, note.path, l.text), () => `${note.path} ${l.text} -> ${later.path} ${m?.text}: neither rewritten, already correct nor listed`);
        } else {
          const written = wrote(later);
          for (const m of parse(later.body).links.filter((x, i) => x.spelling === l.spelling && !written.has(i))) {
            check('P4', ok(m) || listed(o, note.path, m.text), () => `${note.path} changed since the move; ${m.text} does not name its target and is not listed`);
          }
        }
      }
    }
    for (const f of before.files) {
      const g = a.get(f.id);
      check('P3', g && g.path === f.path, () => `${f.path} moved or disappeared in a retarget`);
      if (g.body === f.body) continue;
      counts.P3 = (counts.P3 ?? 0) + 1;
      check('P3', spans.has(f.id) && spansOnly(f.body, g.body, spans.get(f.id)),
        () => `${f.path} changed outside recorded spans of a note at its recorded revision:\n${JSON.stringify(f.body)}\n${JSON.stringify(g.body)}`);
    }
    const records = harness.records();
    const still = new Set(records.filter((s) => s.state === null).map((s) => s.created));
    for (const c of claimed) {
      count('P6');
      if (!c.current) count('P6-changed-note');
      if (!still.has(c.suggestion)) count('P6-suggestion-no-longer-pending');
      const g = a.get(c.note);
      const m = parse(g.body).links[c.index];
      if (m.spelling === c.spelling) continue;
      const t = target(m, g.path, files);
      check('P6', t.kind === 'file' && t.id === c.goal,
        () => `${g.path}: ${c.text}, claimed by the pending suggestion for ${c.from} (${still.has(c.suggestion) ? 'still pending' : 'no longer pending'} after the retarget), was rewritten to ${m.text}, which names ${t.path ?? t.kind}, not that suggestion's target`);
    }
    if (step.from === undefined) {
      const later = rows.filter((s) => s.position > step.position);
      if (later.length) count('P8-later-pairings');
      const entered = new Map(later.map((s) => [s.created, s]));
      for (const f of before.files) {
        const g = a.get(f.id);
        if (g.body === f.body) continue;
        const was = parse(f.body).links, now = parse(g.body).links;
        now.forEach((m, i) => {
          if (m.spelling === was[i]?.spelling) return;
          count('P8');
          const t = target(m, g.path, files);
          const s = t.kind === 'file' ? entered.get(t.id) : undefined;
          check('P8', !s, () => `${g.path}: a retarget at position ${step.position} rewrote ${was[i]?.text} to ${m.text}, which names ${t.path}, a file that entered through the pairing ${s.removed_path} -> ${s.created_path} recorded at position ${s.position}`);
        });
      }
      const state = new Map(records.map((s) => [s.created, s.state]));
      for (const s of later) {
        count('P8');
        check('P8', state.get(s.created) === s.state, () => `a retarget at position ${step.position} changed the suggestion ${s.removed_path} -> ${s.created_path} recorded at position ${s.position} from ${s.state ?? 'pending'} to ${state.get(s.created) ?? 'pending'}`);
      }
    }
  }
  return { generate, apply };
}

// Run sequence i; with `fixed`, replay those concrete steps on that vault instead of generating.
async function sequence(env, kind, seed, i, fixed = null, log = () => {}) {
  const r = rng(seedOf(seed, kind, i));
  const start = fixed?.vault ?? vault(r);
  const directed = !fixed && kind === 'outside' && r() < CHAIN_SHARE;
  env.harness.seed(env.hub, start.files, start.dirs);
  const counts = {};
  const bodies = Object.values(start.files).filter((b) => b !== '');
  if (new Set(bodies).size < bodies.length) counts['vault-equal-bytes'] = 1;
  const { generate, apply } = stepper(env, kind, r, counts, log, directed);
  const steps = [];
  const length = fixed ? fixed.steps.length : 4 + int(r, 4);
  for (let n = 0; n < length; n++) {
    const step = fixed ? fixed.steps[n] : generate();
    steps.push(step);
    try { apply(step, n); } catch (error) { return { error, steps, vault: start, counts }; }
  }
  return { steps, vault: start, counts };
}
// Greedy shrink: drop steps, then seed files, while the same property still fails.
async function shrink(env, kind, seed, i, failed) {
  let best = { vault: failed.vault, steps: failed.steps };
  const property = failed.error.property ?? 'error';
  const fails = async (candidate) => {
    const out = await sequence(env, kind, seed, i, candidate);
    return out.error && (out.error.property ?? 'error') === property ? out : null;
  };
  for (let j = best.steps.length - 1; j >= 0; j--) {
    const candidate = { vault: best.vault, steps: best.steps.filter((_, x) => x !== j) };
    if (await fails(candidate)) best = candidate;
  }
  for (const p of Object.keys(best.vault.files)) {
    const files = { ...best.vault.files };
    delete files[p];
    const candidate = { vault: { files, dirs: best.vault.dirs }, steps: best.steps };
    if (await fails(candidate)) best = candidate;
  }
  const last = await sequence(env, kind, seed, i, best);
  return { ...best, message: (last.error ?? failed.error).message };
}

async function worker(kind, index, workers, count, seed) {
  const { rt, sync, harness } = await runtime();
  const hub = process.env.PROPERTY_HUB ?? fs.mkdtempSync(path.join(os.tmpdir(), 'property-hub-'));
  const env = { rt, sync, harness, hub };
  const totals = { sequences: 0, steps: 0 };
  try {
    for (let i = index; i < count; i += workers) {
      console.log(`AT ${i}`); // the parent's watchdog reports the last sequence a stuck worker started
      const out = await sequence(env, kind, seed, i);
      if (out.error) {
        if (!(out.error instanceof PropertyFailure)) console.log(out.error.stack);
        const repro = await shrink(env, kind, seed, i, out);
        console.log(`FAIL seed=${seed} kind=${kind} sequence=${i} ${out.error.message.split('\n')[0]}`);
        console.log(`MINIMAL ${repro.message.split('\n')[0]}`);
        console.log(`REPRO ${JSON.stringify({ seed, kind, sequence: i, vault: repro.vault, steps: repro.steps })}`);
        process.exitCode = 1;
        return;
      }
      totals.sequences++;
      totals.steps += out.steps.length;
      for (const [name, n] of Object.entries(out.counts)) totals[name] = (totals[name] ?? 0) + n;
    }
  } finally {
    console.log(`SUMMARY ${JSON.stringify(totals)}`);
    harness.dropSchemas();
    fs.rmSync(hub, { recursive: true, force: true });
  }
}

async function replay(kind, i, seed, file) {
  const { rt, sync, harness } = await runtime();
  const hub = fs.mkdtempSync(path.join(os.tmpdir(), 'property-hub-'));
  try {
    const fixed = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    const out = await sequence({ rt, sync, harness, hub }, kind, seed, i, fixed, console.log);
    console.log(JSON.stringify({ vault: out.vault, steps: out.steps }, null, 1));
    if (out.error) { console.log(`FAIL ${out.error.stack}`); process.exitCode = 1; } else console.log('PASS');
  } finally {
    harness.dropSchemas();
    fs.rmSync(hub, { recursive: true, force: true });
  }
}

// Parent: per kind, W workers, each with its own private Postgres; all removed at the end.
async function parent() {
  const opt = (name, fallback) => { const at = argv.indexOf(name); return at < 0 ? fallback : Number(argv[at + 1]); };
  const seed = opt('--seed', SEED), workers = opt('--workers', 8);
  const plan = [['managed', opt('--managed', 2000)], ['outside', opt('--outside', 2000)]];
  console.log(`# property seed=${seed} workers=${workers} ${plan.map(([k, n]) => `${k}=${n}`).join(' ')} mutant=${process.env.NOTES_MOVE_MUTANT ?? ''} node=${process.version}`);
  let failed = false;
  const created = []; // review L8: only directories this run created count as left over
  for (const [kind, count] of plan) {
    if (!count) continue;
    const t0 = Date.now();
    const dirs = [], hubs = [];
    const children = [];
    try {
      for (let w = 0; w < workers; w++) {
        const started = spawnSync(path.join(here, 'pg.sh'), ['start', 'fast'], { encoding: 'utf8' });
        assert.equal(started.status, 0, started.stderr);
        dirs.push(started.stdout.trim());
        created.push(dirs.at(-1));
        // The Sync prototype fsyncs every hub file it writes; durability is not under test here, so the hub scratch
        // directory is on tmpfs. Postgres stays in pg.sh's /tmp/os-notes-move-* directory.
        hubs.push(fs.mkdtempSync('/dev/shm/os-notes-move-property-'));
        created.push(hubs.at(-1));
      }
      const results = await Promise.all(dirs.map((dir, w) => new Promise((resolve) => {
        const child = spawn(process.execPath, [path.join(here, 'property.mjs'), '--worker', kind, String(w), String(workers), String(count), String(seed)],
          { env: { ...process.env, SYNC_PROTOTYPE_PGHOST: dir, TMPDIR: path.join(dir, 'tmp'), PROPERTY_HUB: hubs[w] }, stdio: ['ignore', 'pipe', 'pipe'] });
        children.push(child);
        let out = '', last = Date.now(), at = '';
        const keep = (b) => {
          last = Date.now();
          for (const line of String(b).split('\n')) if (line.startsWith('AT ')) at = line; else if (line) out += `${line}\n`;
        };
        child.stdout.on('data', keep);
        child.stderr.on('data', keep);
        const watchdog = setInterval(() => {
          if (Date.now() - last < 180000) return;
          out += `STUCK worker ${w} for 180 s after ${at}\n`;
          child.kill('SIGKILL');
        }, 5000);
        child.on('close', (code) => {
          clearInterval(watchdog);
          if (code !== 0) for (const other of children) if (other !== child && other.exitCode === null) other.kill('SIGTERM'); // one counterexample is enough
          resolve({ code, out });
        });
      })));
      const totals = {};
      for (const { code, out } of results) {
        const line = out.split('\n').find((l) => l.startsWith('SUMMARY '));
        for (const [name, n] of Object.entries(line ? JSON.parse(line.slice(8)) : {})) totals[name] = (totals[name] ?? 0) + n;
        if (code !== 0) {
          failed = true;
          const lines = out.split('\n').filter((l) => !l.startsWith('SUMMARY ') && l.trim());
          if (lines.length) console.log(lines.join('\n'));
        }
      }
      console.log(`PROPERTY ${kind} ${JSON.stringify(totals)} seconds=${Math.round((Date.now() - t0) / 1000)}${results.every((x) => x.code === 0) ? '' : ' (stopped at the first counterexample)'}`);
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
      for (const dir of dirs) spawnSync(path.join(here, 'pg.sh'), ['stop', dir]);
      for (const hub of hubs) fs.rmSync(hub, { recursive: true, force: true });
    }
  }
  const left = created.filter((d) => fs.existsSync(d));
  console.log(`worker Postgres and hub directories this run created (${created.length}) left: ${left.length}`);
  if (failed || left.length) process.exitCode = 1;
  else console.log('PASS property');
}

if (argv[0] === '--worker') await worker(argv[1], Number(argv[2]), Number(argv[3]), Number(argv[4] ?? 1), Number(argv[5] ?? SEED));
else if (argv[0] === '--replay') await replay(argv[1], Number(argv[2]), Number(argv[3] ?? SEED), argv[4]);
else await parent();
