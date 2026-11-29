// THROWAWAY Notes runtime for issue 34: index worker, move, retarget, suggestions and caller messages.
// Reads Sync only through ./sync-batch.mjs. Its own SQL touches only the `notes` schema.
import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql, json, literal } from '../sync-safety/hub-commit.mjs'; // Postgres transport only
import { serving, view, applySQL } from '../sync-safety/tree-feed.mjs'; // Notes projection (notes schema)
import { publish, position, text } from '../sync-safety/notes-feed.mjs';
import * as sync from './sync-batch.mjs';
import { parse, resolve, target, fileRelative, outstanding, planRepair, planRecorded, key, dirOf, baseOf, isNote } from './links.mjs';

export const ATTEMPTS = 3;
const MUTANT = sync.MUTANT;
const sha = (s) => createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const canon = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const boundary = (point, fault) => { if (point === fault) process.kill(process.pid, 'SIGKILL'); };

// ---------- index worker ----------

const worker = () => json('SELECT row_to_json(w) FROM notes.worker w;');
export const setWorker = (state) => sql(`UPDATE notes.worker SET state = ${text(state)}, error = NULL;`);
const servingName = () => json('SELECT to_json(generation) FROM notes.serving;');

export function initIndex(hub, name = 'g1') {
  sync.build(hub, name);
  publish(name);
}
// Replay whole accepted commits; each commit's rows, its suggestions and the checkpoint commit together.
export function indexStep(hub) {
  const w = worker();
  if (w.state === 'stopped' || w.state === 'rebuilding') return w.state;
  const g = servingName();
  if (g === null) return 'unavailable';
  try {
    for (let page = 0; page < 1000; page++) {
      const batch = sync.feed(position(g), 10);
      if (batch.kind !== 'ok') throw new Error(`feed ${batch.reason}`);
      for (const event of batch.events) {
        if (event.to <= position(g)) continue;
        const result = sync.changes(hub, event);
        if (result.kind !== 'ok') throw new Error(`content ${result.reason}`);
        sql([applySQL(g, result.event, w.state === 'failing'), ...suggestionSQL(g, view(g).entries, result.event)].join('\n'));
      }
      if (batch.next >= batch.observedHead) break;
    }
    if (w.error) sql('UPDATE notes.worker SET error = NULL;');
    return 'ok';
  } catch (error) {
    const message = (error.message.match(/ERROR:.*/) ?? [error.message])[0];
    sql(`UPDATE notes.worker SET error = ${text(message)};`);
    return 'failed';
  }
}
// Q66: a rebuilt generation never sees the outside moves' commits, so it forgets every pending suggestion. An explicit
// rebuild names them and proceeds only when confirmed.
export function rebuild(hub, name, { confirm = false } = {}) {
  const s = serving();
  const pending = s.kind === 'ok' ? open(s).map(({ from, to }) => ({ from, to })) : [];
  if (pending.length && !confirm) return { kind: 'confirm-needed', pending };
  sync.build(hub, name); // private, complete generation from a consistent snapshot
  publish(name); // atomic switch; refuses to regress
  setWorker('running');
  return { kind: 'rebuilt', forgotten: pending };
}
export function indexStatus() {
  const w = worker();
  const at = json('SELECT to_json(g.position) FROM notes.serving s LEFT JOIN notes.generations g ON g.name = s.generation;');
  const observedHead = sync.head();
  const state = w.state === 'stopped' ? 'stopped' : w.state === 'rebuilding' ? 'rebuilding' : w.error ? 'failed'
    : at === null ? 'unavailable' : at < observedHead ? 'catching-up' : 'ready';
  return { state, position: at, observedHead, ...(w.error ? { error: w.error } : {}) };
}
// shortcut: the waiting caller gives the worker its turn instead of a separate worker process.
function waitIndex(hub, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    const target = sync.head();
    indexStep(hub);
    const s = serving();
    if (s.kind === 'ok' && s.position >= target) return s;
    if (Date.now() >= deadline) return { kind: 'not-ready', index: indexStatus() };
    sleep(50);
  }
}

// ---------- shared repair planning ----------

const filesOf = (rows) => rows.filter((r) => r.kind === 'file');
const idsOf = (rows) => filesOf(rows).map((r) => ({ id: r.id, path: r.path }));
function blockedOf(rows) {
  const conflicted = sync.conflicts();
  const blocked = new Map();
  for (const r of filesOf(rows)) {
    if (conflicted.has(r.id)) blocked.set(r.id, 'unresolved-sync-conflict');
    else if (isNote(r.path) && sha(r.body) !== r.hash) blocked.set(r.id, 'not-utf8');
  }
  return blocked;
}
const planned = (plan, rows) => {
  const version = new Map(rows.map((r) => [r.id, r.content]));
  return plan.edits.map((e) => ({ entry: e.id, expected: version.get(e.id), body: MUTANT.has('reserialize') ? reserialize(e.body) : e.body }));
};
// pinned: Q65 rule 3, see pins().
function repairPlan(rows, at, move, beforePath, afterPath, pinned) {
  const files = filesOf(rows);
  const before = files.map((r) => ({ id: r.id, path: beforePath(r) }));
  const after = files.map((r) => ({ id: r.id, path: afterPath(r) }));
  const notes = files.filter((r) => isNote(r.path)).map((r) => ({ id: r.id, revision: r.content, before: beforePath(r), after: afterPath(r), body: r.body }));
  const plan = MUTANT.has('text-replace') ? textReplace(before, after, notes)
    : planRepair({ before, after, notes, blocked: blockedOf(rows), pinned, q60: !MUTANT.has('no-q60') });
  if (MUTANT.has('drop-edit')) plan.edits = plan.edits.slice(0, -1); // negative control for property P1
  return { position: at, move, edits: planned(plan, rows), report: { repaired: plan.repaired, review: plan.review, skipped: false } };
}
// Negative control: naive search-and-replace of the moved file's old name.
function textReplace(before, after, notes) {
  const moved = before.filter((b, i) => after[i].path !== b.path);
  const stem = (p) => p.replace(/\.md$/i, '');
  const edits = [];
  for (const n of notes) {
    let body = n.body;
    for (const b of moved) {
      const a = after.find((x) => x.id === b.id);
      body = body.split(stem(b.path)).join(stem(a.path)).split(stem(baseOf(b.path))).join(stem(baseOf(a.path)));
    }
    if (body !== n.body) edits.push({ id: n.id, body, count: 1 });
  }
  return { edits, review: [], repaired: edits.length, affected: edits.length };
}
// Negative control: rewrite the whole note (newlines, trailing newline, YAML inline lists as block lists).
function reserialize(body) {
  const out = body.replace(/\r\n?/g, '\n').replace(/^([\w-]+): \[(.*)\]$/gm,
    (_, k, items) => `${k}:\n${items.split(/,\s*/).map((i) => `  - ${i}`).join('\n')}`);
  return out.endsWith('\n') ? out : `${out}\n`;
}

// ---------- one operation: plan at P, submit conditional on P, replan on refusal ----------

function receiptOutcome(hub, input) {
  const row = sync.outcome(hub, input.op);
  if (!row) return null;
  if (canon(row.request.intent?.input) !== canon(input)) return { kind: 'rejected', op: input.op, reason: 'operation-id-reused' };
  return finish(input, row.outcome, row.request.intent.report);
}
function finish(input, result, report) {
  const done = input.kind === 'move' ? 'moved' : 'retargeted';
  if (result.kind === 'accepted') {
    return { kind: done, op: input.op, from: input.from, to: input.to, position: result.generation, ...report, index: indexStatus() };
  }
  return { kind: `not-${done}`, op: input.op, from: input.from, to: input.to, reason: `sync-${result.reason}` };
}
function run(hub, input, planner, { fault = '', beforeSubmit } = {}) {
  const prior = receiptOutcome(hub, input);
  if (prior) return prior;
  const refused = `not-${input.kind === 'move' ? 'moved' : 'retargeted'}`;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const plan = planner();
    if (plan.refuse) {
      return { kind: refused, op: input.op, from: input.from, to: input.to, reason: plan.refuse,
        ...(plan.index ? { index: plan.index } : {}), ...(plan.newer ? { newer: plan.newer } : {}) };
    }
    boundary('planned', fault);
    beforeSubmit?.(attempt);
    // A retarget with nothing to rewrite (everything listed for review) submits no empty Sync batch.
    if (!plan.move && !plan.edits.length) return finish(input, { kind: 'accepted', generation: plan.position }, plan.report);
    const intent = { input, report: plan.report };
    const edits = plan.edits.map((e) => ({ entry: e.entry, expected: e.expected, hash: sha(e.body) }));
    let result;
    if (MUTANT.has('sequence') && plan.move) {
      // Negative control: move first, then each rewrite as its own Sync request.
      result = sync.submitAt(hub, { id: input.op, atPosition: plan.position, move: plan.move, edits: [], intent }, [], fault);
      if (result.kind === 'accepted') {
        plan.edits.forEach((e, i) => sync.submitAt(hub, { id: `${input.op}#edit${i}`, atPosition: result.generation + i,
          move: null, edits: [edits[i]], intent: { input, part: i } }, [e.body]));
      }
    } else {
      try {
        result = sync.submitAt(hub, { id: input.op, atPosition: plan.position, move: plan.move, edits, intent },
          plan.edits.map((e) => e.body), fault);
      } catch (error) {
        // A same-identity retry committed first at a later position (review N2): its receipt is this outcome.
        const prior = /operation identity reused/.test(error.message) && receiptOutcome(hub, input);
        if (!prior) throw error;
        return prior;
      }
    }
    if (result.kind === 'position-changed') continue;
    try { indexStep(hub); } catch { /* a durable commit stays committed; status reports the index */ }
    return finish(input, result, plan.report);
  }
  return { kind: refused, op: input.op, from: input.from, to: input.to, reason: 'atlas-kept-changing', attempts: ATTEMPTS };
}

// Atlas paths only: no leading or trailing '/', no empty, '.' or '..' segments (review N5).
const atlasPath = (p) => typeof p === 'string' && p.split('/').every((s) => s && s !== '.' && s !== '..');

// input: { op, from, to, noRepair }
export function move(hub, raw, options = {}) {
  const input = { kind: 'move', op: raw.op, from: raw.from, to: raw.to, noRepair: Boolean(raw.noRepair) };
  if (typeof input.op !== 'string' || !input.op || !atlasPath(input.from) || !atlasPath(input.to) || input.from === input.to) {
    return { kind: 'rejected', reason: 'invalid-input' };
  }
  const waitMs = options.waitMs ?? 1500;
  return run(hub, input, () => {
    const listing = sync.accepted(); // index-independent browsing
    const listed = listing.rows.find((r) => r.path === input.from);
    const emptyFolder = listed?.kind === 'dir' && !listing.rows.some((r) => r.path.startsWith(`${input.from}/`));
    let rows = listing.rows, at = listing.position, repair = !input.noRepair && !emptyFolder, indexed = null;
    if (repair) {
      indexed = waitIndex(hub, waitMs);
      if (indexed.kind !== 'ok') return { refuse: 'index-not-ready', index: indexed.index };
      rows = indexed.entries; at = indexed.position;
    }
    const byPath = new Map(rows.map((r) => [r.path, r]));
    const source = byPath.get(input.from);
    if (!source) return { refuse: 'source-missing' };
    const name = baseOf(input.to), parentPath = dirOf(input.to);
    const parent = parentPath ? byPath.get(parentPath) : null;
    if (!name || (parentPath && parent?.kind !== 'dir')) return { refuse: 'destination-folder-missing' };
    if (source.kind === 'dir' && (input.to === source.path || input.to.startsWith(`${source.path}/`))) return { refuse: 'destination-inside-source' };
    if (rows.some((r) => r.id !== source.id && key(r.path) === key(input.to))) return { refuse: 'destination-occupied' };
    const spec = { entry: source.id, parent: parent?.id ?? null, name };
    if (!repair) return { position: at, move: spec, edits: [], report: { repaired: 0, review: [], skipped: input.noRepair } };
    const relocate = (p) => (p === source.path ? input.to : p.startsWith(`${source.path}/`) ? input.to + p.slice(source.path.length) : p);
    // Negative control for property P7: the managed move ignores Q65 rule 3.
    return repairPlan(rows, at, spec, (r) => r.path, (r) => relocate(r.path), MUTANT.has('ignore-pins') ? new Map() : pins(indexed));
  }, options);
}

// ---------- outside moves: the record, suggestions, retarget and dismiss (Q65) ----------

// Rows of notes.suggestions in generation g (every state), oldest first.
const storedSuggestions = (g) => json(`SELECT coalesce(json_agg(s ORDER BY position, created), '[]') FROM notes.suggestions s
  WHERE generation = ${text(g)};`);
// Follow outside-move pairings from a recorded identity: a removed file paired with an identical creation continues as
// that creation (supervisor default G3). `usable(s)` says whether pairing s may be followed. `current`: the identity is
// still at the recorded revision (a creation starts with the bytes the removed file had at its last revision).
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
const anyPairing = () => true;
// The record as planRecorded items against `rows`. Whether a link already names its target follows every pairing not
// dismissed; `usable` decides whether THIS retarget may rely on a pairing to rewrite (rule 4 batch, supervisor G3).
function itemsFor(rows, all, s, usable = anyPairing) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pairs = new Map(all.map((x) => [x.removed, x]));
  return s.links.map((l) => {
    const n = follow(pairs, l.note, l.revision, anyPairing), t = follow(pairs, l.target, null, anyPairing);
    const row = n.id === undefined ? null : byId.get(n.id) ?? null;
    const goal = t.id === undefined ? null : byId.get(t.id);
    const stop = !row ? 'note-removed'
      : follow(pairs, l.note, l.revision, usable).stop === 'pending' ? 'note-pending-outside-move'
        : goal?.kind !== 'file' ? 'target-removed'
          : follow(pairs, l.target, null, usable).stop === 'pending' ? 'target-pending-outside-move' : null;
    let current = Boolean(row) && n.current && row.content === n.revision;
    // Negative control for property P3: rewrite a recorded span although the note changed.
    if (row && !current && MUTANT.has('rewrite-changed')) current = parse(row.body).links.some((x) => x.start === l.start && x.spelling === l.spelling);
    return { path: row?.path ?? l.path, start: l.start, spelling: l.spelling, text: l.text, relative: l.relative,
      note: row ? { id: row.id, path: row.path, body: row.body, current } : null, target: goal?.kind === 'file' ? goal.id : null, stop };
  });
}
// A suggestion is settled when no recorded link is left to rewrite or list (supervisor default G5).
const settled = (rows, all, s) => planRecorded({ files: idsOf(rows), items: itemsFor(rows, all, s) }).outcomes
  .every((o) => o === 'correct' || o === 'gone');

// Q65 record, built by the index from the before-state it already holds, for every unique byte-identical pair of a
// removed and a created non-empty file in ONE commit (Q57): inbound links that named the removed file, and the removed
// note's own links with the file each named. Rule 2: a link an earlier pending suggestion claims stays its own: the same
// note, revision and span (following pairings), or a link rule 3 pins for it (pins(): the exact span while the note is
// unchanged, the spelling rule once it changed). A note removed in the same commit is skipped as an inbound source: if it
// was paired, the link is recorded as that note's own link; otherwise it is gone.
function suggestionSQL(g, before, event) {
  const old = new Map(before.map((r) => [r.id, r]));
  const removed = event.removed.map((id) => old.get(id)).filter((r) => r?.kind === 'file' && r.body !== '');
  const created = event.upserted.filter((r) => r.kind === 'file' && !old.has(r.id) && r.body !== '');
  const pairs = removed.flatMap((r) => {
    const match = created.filter((c) => c.hash === r.hash);
    return match.length === 1 && removed.filter((x) => x.hash === r.hash).length === 1 ? [{ r, c: match[0] }] : [];
  });
  const stored = storedSuggestions(g);
  if (!pairs.length && !stored.some((s) => s.state === null)) return [];
  const gone = new Set(event.removed);
  const files = idsOf(before);
  const byPairing = new Map(stored.map((x) => [x.removed, x]));
  const owned = new Set(stored.filter((s) => s.state === null).flatMap((s) => s.links.map((l) => {
    const n = follow(byPairing, l.note, l.revision, anyPairing);
    return n.current ? `${n.id} ${n.revision} ${l.start}` : null;
  })));
  // Negative control for property P6: rule 2 by note, revision and span only (the 7fdf8b7 definition, review B1).
  const pinned = MUTANT.has('rule2-revision') ? new Map() : pins({ generation: g, entries: before });
  const fresh = pairs.map(({ r, c }) => {
    const links = [];
    const add = (note, l, id) => {
      if (!owned.has(`${note.id} ${note.content} ${l.start}`) && !pinned.get(note.id)?.has(l.start)) links.push({ note: note.id, path: note.path, revision: note.content,
        start: l.start, end: l.end, spelling: l.spelling, text: l.text, target: id, relative: fileRelative(l, note.path, files) === id });
    };
    if (isNote(r.path)) {
      for (const l of parse(r.body).links) {
        const t = l.spelling === '' ? null : target(l, r.path, files);
        if (t?.kind === 'file') add(r, l, t.id);
      }
    }
    for (const n of filesOf(before)) {
      if (n.id === r.id || gone.has(n.id) || !isNote(n.path)) continue;
      for (const l of parse(n.body).links) {
        const t = l.spelling === '' ? null : target(l, n.path, files);
        if (t?.kind === 'file' && t.id === r.id) add(n, l, r.id);
      }
    }
    return { position: event.to, removed: r.id, removed_path: r.path, removed_revision: r.content, created: c.id,
      created_path: c.path, created_revision: c.content, hash: r.hash, links, state: null };
  });
  const changed = new Set([...event.removed, ...event.upserted.map((u) => u.id)]);
  const after = [...before.filter((r) => !changed.has(r.id)), ...event.upserted];
  const all = [...stored, ...fresh];
  const done = new Set(all.filter((s) => s.state === null && settled(after, all, s)).map((s) => s.created));
  return [...fresh.map((p) => `INSERT INTO notes.suggestions VALUES (${text(g)}, ${p.position}, ${text(p.removed)}, ${text(p.removed_path)},
      ${p.removed_revision}, ${text(p.created)}, ${text(p.created_path)}, ${p.created_revision}, ${text(p.hash)}, ${literal(p.links)},
      ${done.has(p.created) ? "'resolved'" : 'NULL'});`),
    ...stored.filter((s) => done.has(s.created)).map((s) => `UPDATE notes.suggestions SET state = 'resolved'
      WHERE generation = ${text(g)} AND created = ${text(s.created)};`)];
}

// Pending suggestions at the index's position, each with `from` (removed path) and `to` (where the moved file is now,
// following later outside renames; its last known path if it was removed).
function open(indexed) {
  const all = storedSuggestions(indexed.generation);
  const pairs = new Map(all.map((x) => [x.removed, x]));
  const byId = new Map(indexed.entries.map((e) => [e.id, e]));
  return all.filter((s) => s.state === null).map((s) => {
    const t = follow(pairs, s.created, null, anyPairing);
    return { ...s, all, from: s.removed_path, to: byId.get(t.id)?.path ?? s.created_path };
  });
}
// Plan one retarget over `batch` (pending suggestions) as ONE set of edits: every recorded link ends rewritten, already
// correct, no longer there or listed (rule 1, rule 4). A resolved pairing is followed only if it was recorded at or before
// `position`, the position the caller was shown (G11, fourth review B1).
function retargetPlan(indexed, batch, position = Infinity) {
  const rows = indexed.entries;
  const inBatch = new Set(batch.map((s) => s.created));
  // Negative control for property P8: follow resolved pairings recorded after the position (the ed9b056 rule).
  const usable = (x) => inBatch.has(x.created) || (x.state === 'resolved' && (x.position <= position || MUTANT.has('unbound-pairings')));
  const items = batch.flatMap((s) => itemsFor(rows, s.all, s, usable));
  const plan = planRecorded({ files: idsOf(rows), items, blocked: blockedOf(rows) });
  // Negative control for property P4: drop the links listed because their note changed.
  if (MUTANT.has('retarget-unlisted')) plan.review = plan.review.filter((r) => r.reason !== 'note-changed-since-move');
  return { position: indexed.position, move: null, edits: planned(plan, rows), rewrite: plan.rewrite,
    report: { repaired: plan.repaired, review: plan.review, skipped: false } };
}
// Q65 rule 3: links recorded by a pending suggestion that do not name their target yet, by note: a managed move lists
// them instead of rewriting them.
function pins(indexed) {
  const pinned = new Map();
  if (!indexed) return pinned;
  const files = idsOf(indexed.entries);
  for (const s of open(indexed)) {
    for (const item of itemsFor(indexed.entries, s.all, s)) {
      if (!item.note) continue;
      for (const l of outstanding(item, files)) {
        if (!pinned.has(item.note.id)) pinned.set(item.note.id, new Set());
        pinned.get(item.note.id).add(l.start);
      }
    }
  }
  return pinned;
}
const label = (r) => (r.kind === 'file' ? r.path : r.kind === 'ambiguous' ? `ambiguous: ${r.candidates.join(', ')}` : r.kind);
// N10: every recorded link with what it names now in the note's current text (or that it is no longer there), and what
// `retarget` of that suggestion alone would rewrite and list. `position` is the index position it was read at; `retarget`
// with no argument takes it and applies only suggestions recorded at or before it (review L1).
export function suggestions(hub) {
  const indexed = serving();
  if (indexed.kind !== 'ok') return { position: null, pending: [] };
  const files = idsOf(indexed.entries);
  return { position: indexed.position, pending: open(indexed).map((s) => {
    const recorded = itemsFor(indexed.entries, s.all, s).map((item) => {
      const now = !item.note ? 'note removed' : parse(item.note.body).links
        .find((l) => l.spelling === item.spelling && (!item.note.current || l.start === item.start));
      return { note: item.path, link: item.text, now: typeof now === 'string' ? now : now ? label(target(now, item.note.path, files)) : 'no longer there' };
    });
    const plan = retargetPlan(indexed, [s]);
    return { position: s.position, from: s.from, to: s.to, recorded, rewrite: plan.rewrite, review: plan.report.review };
  }) };
}
// input: { op, from (removed path), to (moved file's current path) } for one suggestion, or { op, position } for every
// pending suggestion recorded at or before `position`, the index position `suggestions` was read at. The position is part
// of the request, so repeating an operation id never applies a suggestion the caller was not shown (review L1). A position
// above the index's position was never shown and is refused (fourth review N3); the index position never regresses.
export function retarget(hub, raw, options = {}) {
  const every = raw.from === undefined && raw.to === undefined;
  const input = every ? { kind: 'retarget', op: raw.op, position: raw.position } : { kind: 'retarget', op: raw.op, from: raw.from, to: raw.to };
  if (![input.op, ...(every ? [] : [input.from, input.to])].every((v) => typeof v === 'string' && v)
    || (every && !(Number.isInteger(input.position) && input.position >= 0 && input.position <= (indexStatus().position ?? Infinity)))) {
    return { kind: 'rejected', reason: 'invalid-input' };
  }
  return run(hub, input, () => {
    const indexed = waitIndex(hub, options.waitMs ?? 1500);
    if (indexed.kind !== 'ok') return { refuse: 'index-not-ready', index: indexed.index };
    const pending = open(indexed);
    if (!every) {
      const batch = pending.filter((s) => s.from === input.from && s.to === input.to);
      return batch.length ? retargetPlan(indexed, batch) : { refuse: 'no-valid-suggestion' };
    }
    const batch = pending.filter((s) => s.position <= input.position);
    const newer = pending.length - batch.length;
    if (!batch.length) return { refuse: 'no-valid-suggestion', newer };
    const plan = retargetPlan(indexed, batch, input.position);
    plan.report.newer = newer;
    return plan;
  }, options);
}
// The owner rejects a suggestion: it stops being pending. Notes changes no note and Sync commits nothing.
export function dismiss(hub, raw) {
  const indexed = serving();
  const s = indexed.kind === 'ok' && open(indexed).find((x) => x.from === raw.from && x.to === raw.to);
  if (!s) return { kind: 'not-dismissed', reason: 'no-valid-suggestion' };
  sql(`UPDATE notes.suggestions SET state = 'dismissed' WHERE generation = ${text(indexed.generation)} AND created = ${text(s.created)};`);
  return { kind: 'dismissed', from: s.from, to: s.to };
}

// Ordinary conditional save of one note (no repair involved): stale `expected` becomes a Sync conflict.
export function saveNote(hub, op, notePath, expected, body) {
  const row = sync.accepted().rows.find((r) => r.path === notePath && r.kind === 'file');
  if (!row) return { kind: 'not-saved', reason: 'source-missing' };
  const result = sync.save(hub, op, row.id, expected, body);
  try { indexStep(hub); } catch { /* saved regardless of indexing */ }
  return result.kind === 'accepted' ? { kind: 'saved', position: result.generation } : { kind: 'not-saved', reason: result.reason };
}

// ---------- reading ----------

export function linksOf(notePath) {
  const s = serving();
  if (s.kind !== 'ok') return { kind: 'unavailable', index: indexStatus() };
  const note = s.entries.find((e) => e.path === notePath && e.kind === 'file');
  if (!note) return { kind: 'missing' };
  const files = filesOf(s.entries).map((e) => ({ id: e.id, path: e.path }));
  const parsed = parse(note.body);
  return { kind: 'ok', position: s.position, frontmatter: parsed.frontmatter, links: parsed.links.map((l) => {
    const r = l.spelling === '' ? { kind: 'same-note' } : resolve(l.spelling, note.path, files);
    return { text: l.text, origin: l.origin, ...(l.block ? { unsupported: 'block-reference' } : {}), result: label(r) };
  }) };
}

const words = {
  'index-not-ready': 'the link index has not caught up with the Atlas',
  'atlas-kept-changing': 'the Atlas kept changing, try again',
  'source-missing': 'there is nothing at the source path',
  'destination-folder-missing': 'the destination folder does not exist',
  'destination-inside-source': 'a folder cannot move inside itself',
  'destination-occupied': 'something already exists at the destination',
  'no-valid-suggestion': 'that suggestion is no longer valid',
};
// Plain-language result a caller sees. Never says "all repaired" when anything is listed for review.
export function describe(o) {
  const verb = o.kind?.includes('retarget') ? 'Retargeted links for' : 'Moved';
  const newer = o.newer ? ` ${o.newer} newer suggestion${o.newer === 1 ? ' was' : 's were'} not applied (${o.newer === 1 ? 'it was' : 'they were'} recorded after the suggestions you confirmed).` : '';
  if (o.kind === 'moved' || o.kind === 'retargeted') {
    const head = o.from === undefined ? `Retargeted links for every pending suggestion.${newer}` : `${verb} ${o.from} → ${o.to}.`;
    const index = o.index && o.index.state !== 'ready' ? ` (Search index: ${o.index.state}; the move itself is saved.)` : '';
    if (o.skipped) return `${head} Links were NOT repaired (--no-repair was requested).${index}`;
    if (!o.review.length) return `${head} ${o.repaired ? `All ${o.repaired} affected links repaired (all links this prototype's parser recognises).` : 'No links needed repair.'}${index}`;
    return `${head} ${o.repaired} links repaired; ${o.review.length} need review:${index}\n${o.review
      .map((r) => `  - ${r.note}: ${r.link} (${r.reason})`).join('\n')}`;
  }
  if (o.kind === 'not-moved' || o.kind === 'not-retargeted') {
    const why = words[o.reason] ?? `Sync refused it (${o.reason.replace(/^sync-/, '')})`;
    return `Not ${o.kind === 'not-moved' ? 'moved' : 'retargeted'}: ${why}${o.index ? ` (index: ${o.index.state})` : ''}. Nothing was changed.${newer}`;
  }
  if (o.kind === 'unknown') return `Outcome unknown (the response was lost). Repeat the same command with operation id ${o.op} to recover it; do not issue a new move.`;
  if (o.kind === 'rejected') return o.reason === 'operation-id-reused'
    ? `Rejected: operation id ${o.op} was already used for a different request. Nothing was changed.` : `Rejected: ${o.reason}.`;
  return JSON.stringify(o);
}

const script = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === script && process.argv[2] === '--worker') {
  const [action, hub, input, fault = ''] = process.argv.slice(3);
  const operation = action === 'move' ? move : retarget;
  console.log(JSON.stringify(operation(hub, JSON.parse(input), { fault })));
}
