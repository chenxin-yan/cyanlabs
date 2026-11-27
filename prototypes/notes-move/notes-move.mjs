// THROWAWAY Notes runtime for issue 34: index worker, move, retarget, suggestions and caller messages.
// Reads Sync only through ./sync-batch.mjs. Its own SQL touches only the `notes` schema.
import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql, json, literal } from '../sync-safety/hub-commit.mjs'; // Postgres transport only
import { serving, view, applySQL } from '../sync-safety/tree-feed.mjs'; // Notes projection (notes schema)
import { publish, position, text } from '../sync-safety/notes-feed.mjs';
import * as sync from './sync-batch.mjs';
import { parse, resolve, planRepair, key, dirOf, baseOf, isNote } from './links.mjs';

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
        const inserts = suggestionsFor(view(g).entries, result.event).map((p) => `INSERT INTO notes.suggestions VALUES (
          ${text(g)}, ${result.event.to}, ${text(p.removed.id)}, ${text(p.removed.path)}, ${text(p.created.id)}, ${text(p.created.hash)}, ${literal(p.links)});`);
        sql([applySQL(g, result.event, w.state === 'failing'), ...inserts].join('\n'));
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
export function rebuild(hub, name) {
  sync.build(hub, name); // private, complete generation from a consistent snapshot
  publish(name); // atomic switch; refuses to regress
  setWorker('running');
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
function repairPlan(rows, at, move, beforePath, afterPath, recorded = null) {
  const conflicted = sync.conflicts();
  const blocked = new Map();
  for (const r of filesOf(rows)) {
    if (conflicted.has(r.id)) blocked.set(r.id, 'unresolved-sync-conflict');
    else if (isNote(r.path) && sha(r.body) !== r.hash) blocked.set(r.id, 'not-utf8');
  }
  const files = filesOf(rows);
  const before = files.map((r) => ({ id: r.id, path: beforePath(r) }));
  const after = files.map((r) => ({ id: r.id, path: afterPath(r) }));
  const notes = files.filter((r) => isNote(r.path)).map((r) => ({ id: r.id, revision: r.content, before: beforePath(r), after: afterPath(r), body: r.body }));
  const plan = MUTANT.has('text-replace') ? textReplace(before, after, notes) : planRepair({ before, after, notes, blocked, recorded });
  const version = new Map(rows.map((r) => [r.id, r.content]));
  const edits = plan.edits.map((e) => ({ entry: e.id, expected: version.get(e.id),
    body: MUTANT.has('reserialize') ? reserialize(e.body) : e.body }));
  return { position: at, move, edits, affected: plan.affected, rewrite: plan.rewrite ?? [],
    report: { repaired: plan.repaired, review: plan.review, skipped: false } };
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
    if (plan.refuse) return { kind: refused, op: input.op, from: input.from, to: input.to, reason: plan.refuse, ...(plan.index ? { index: plan.index } : {}) };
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
    let rows = listing.rows, at = listing.position, repair = !input.noRepair && !emptyFolder;
    if (repair) {
      const indexed = waitIndex(hub, waitMs);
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
    return repairPlan(rows, at, spec, (r) => r.path, (r) => relocate(r.path));
  }, options);
}

// ---------- external moves: suggestions and retarget ----------

// Q59: retarget rewrites only the links recorded as pointing at the removed file when its commit was indexed, in
// notes still at the recorded revision. Links the virtual-tree diff (created file put back at the removed path)
// would also change are listed for review with a reason, never rewritten.
function retargetPlan(rows, s) {
  const created = rows.find((r) => r.id === s.created && r.kind === 'file');
  if (!created || created.hash !== s.hash) return null;
  if (rows.some((r) => key(r.path) === key(s.removedPath))) return null;
  const plan = repairPlan(rows, null, null, (r) => (r.id === s.created ? s.removedPath : r.path), (r) => r.path,
    { target: s.created, notes: s.links });
  return { created, plan };
}
// Notes that pointed at `fileId` in the index's before-state: identity, content revision, each link's span and spelling.
function linksTo(entries, fileId) {
  const files = filesOf(entries).map((r) => ({ id: r.id, path: r.path }));
  return filesOf(entries).filter((r) => isNote(r.path) && r.id !== fileId).flatMap((r) => {
    const links = parse(r.body).links.filter((l) => {
      const was = l.spelling === '' ? null : resolve(l.spelling, r.path, files);
      return was?.kind === 'file' && was.id === fileId;
    }).map(({ start, spelling, text: authored }) => ({ start, spelling, text: authored }));
    return links.length ? [{ note: r.id, path: r.path, revision: r.content, links }] : [];
  });
}
// Unique byte-identical removed/created pair inside ONE accepted commit, with something to repair.
function suggestionsFor(before, event) {
  const old = new Map(before.map((r) => [r.id, r]));
  const removed = event.removed.map((id) => old.get(id)).filter((r) => r?.kind === 'file');
  const created = event.upserted.filter((r) => r.kind === 'file' && !old.has(r.id));
  const changed = new Set([...event.removed, ...event.upserted.map((u) => u.id)]);
  const after = [...before.filter((r) => !changed.has(r.id)), ...event.upserted];
  return removed.flatMap((r) => {
    const match = created.filter((c) => c.hash === r.hash);
    if (match.length !== 1 || removed.filter((x) => x.hash === r.hash).length !== 1) return [];
    const links = linksTo(before, r.id);
    const check = retargetPlan(after, { created: match[0].id, removedPath: r.path, hash: r.hash, links });
    return check && check.plan.affected > 0 ? [{ removed: r, created: match[0], links }] : [];
  });
}
const label = (r) => (r.kind === 'file' ? r.path : r.kind === 'ambiguous' ? `ambiguous: ${r.candidates.join(', ')}` : r.kind);
// Valid suggestions with their plan: every recorded link (note, authored text, what it resolves to now), the links a
// confirmation would rewrite, and the links listed for review.
function pending(indexed) {
  const stored = json(`SELECT coalesce(json_agg(s ORDER BY position, created), '[]') FROM notes.suggestions s
    WHERE generation = ${text(indexed.generation)} AND position <= ${indexed.position};`);
  const files = filesOf(indexed.entries).map((e) => ({ id: e.id, path: e.path }));
  const byId = new Map(indexed.entries.map((e) => [e.id, e]));
  return stored.flatMap((s) => {
    const check = retargetPlan(indexed.entries, { created: s.created, removedPath: s.removed_path, hash: s.hash, links: s.links });
    if (!check || check.plan.affected === 0) return [];
    const recorded = s.links.flatMap((n) => n.links.map((l) => {
      const note = byId.get(n.note);
      return { note: note?.path ?? n.path, link: l.text, now: note ? label(resolve(l.spelling, note.path, files)) : 'note removed' };
    }));
    return [{ position: s.position, from: s.removed_path, to: check.created.path, recorded,
      rewrite: check.plan.rewrite, review: check.plan.report.review, plan: check.plan }];
  });
}
export function suggestions(hub) {
  const s = serving();
  return s.kind === 'ok' ? pending(s).map(({ plan, ...shown }) => shown) : [];
}
// input: { op, from (removed path), to (created file's current path) }
export function retarget(hub, raw, options = {}) {
  const input = { kind: 'retarget', op: raw.op, from: raw.from, to: raw.to };
  if (![input.op, input.from, input.to].every((v) => typeof v === 'string' && v)) return { kind: 'rejected', reason: 'invalid-input' };
  return run(hub, input, () => {
    const indexed = waitIndex(hub, options.waitMs ?? 1500);
    if (indexed.kind !== 'ok') return { refuse: 'index-not-ready', index: indexed.index };
    const s = pending(indexed).find((x) => x.from === input.from && x.to === input.to);
    if (!s) return { refuse: 'no-valid-suggestion' };
    return { ...s.plan, position: indexed.position };
  }, options);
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
  if (o.kind === 'moved' || o.kind === 'retargeted') {
    const head = `${verb} ${o.from} → ${o.to}.`;
    const index = o.index && o.index.state !== 'ready' ? ` (Search index: ${o.index.state}; the move itself is saved.)` : '';
    if (o.skipped) return `${head} Links were NOT repaired (--no-repair was requested).${index}`;
    if (!o.review.length) return `${head} ${o.repaired ? `All ${o.repaired} affected links repaired (all links this prototype's parser recognises).` : 'No links needed repair.'}${index}`;
    return `${head} ${o.repaired} links repaired; ${o.review.length} need review:${index}\n${o.review
      .map((r) => `  - ${r.note}: ${r.link} (${r.reason})`).join('\n')}`;
  }
  if (o.kind === 'not-moved' || o.kind === 'not-retargeted') {
    const why = words[o.reason] ?? `Sync refused it (${o.reason.replace(/^sync-/, '')})`;
    return `Not ${o.kind === 'not-moved' ? 'moved' : 'retargeted'}: ${why}${o.index ? ` (index: ${o.index.state})` : ''}. Nothing was changed.`;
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
