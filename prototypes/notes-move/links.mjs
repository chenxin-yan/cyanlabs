// THROWAWAY Notes-side link logic for issue 34. Pure functions: no Sync, SQL or filesystem access.
// Parses links with exact destination spans, resolves them under the ADR-0013 profile, generates
// spellings and computes move repair as a before/after resolution diff. Not a production parser.

export const key = (s) => s.normalize('NFC').toLowerCase();
export const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);
export const isNote = (p) => key(p).endsWith('.md');
const stem = (p) => (isNote(p) ? p.slice(0, -3) : p);

// ---------- parsing ----------

function lines(text, from = 0) {
  const out = [];
  for (let start = from; start < text.length;) {
    const nl = text.indexOf('\n', start);
    const end = nl === -1 ? text.length : nl;
    const content = text[end - 1] === '\r' && end > start ? end - 1 : end;
    out.push({ start, end: content, line: text.slice(start, content) });
    start = nl === -1 ? text.length : nl + 1;
  }
  return out;
}

// shortcut: tiny YAML subset (key: scalar | key: [flow] | key: + "- item" lines | comments); anything else
// counts as unparseable. A production YAML parser must replace this before relying on the diagnosis.
function scalarOk(v) {
  v = v.trim();
  if (v === '') return true;
  if (v[0] === '"') return /^"(?:[^"\\]|\\.)*"\s*(#.*)?$/.test(v);
  if (v[0] === "'") return /^'(?:[^']|'')*'\s*(#.*)?$/.test(v);
  if (v[0] === '[') {
    const m = /^\[(.*)\]\s*(#.*)?$/.exec(v);
    return Boolean(m) && !/[[\]{}"']/.test(m[1].replace(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'/g, 'q'));
  }
  return !/^[{|>@`%&*!]/.test(v);
}
function yamlOk(fmLines) {
  return fmLines.every(({ line }) => {
    if (/^\s*(#.*)?$/.test(line)) return true;
    if (line.includes('\t')) return false;
    const pair = /^[A-Za-z0-9_][^:]*:(?:\s+(.*))?$/.exec(line);
    if (pair) return scalarOk(pair[1] ?? '');
    const item = /^\s+-(?:\s+(.*))?$/.exec(line);
    return item ? scalarOk(item[1] ?? '') : false;
  });
}

function wikilink(text, open, close, origin) {
  const start = open + 2;
  const inner = text.slice(start, close);
  if (inner.includes('[[') || inner.includes('\n')) return null;
  const pipe = inner.indexOf('|');
  const left = pipe < 0 ? inner : inner.slice(0, pipe);
  const hash = left.indexOf('#');
  const spelling = hash < 0 ? left : left.slice(0, hash);
  const fragment = hash < 0 ? null : left.slice(hash);
  const embed = text[open - 1] === '!';
  return { origin, syntax: 'wiki', embed, start, end: start + spelling.length, spelling, fragment,
    block: fragment !== null && fragment.split('#').some((part) => part.startsWith('^')),
    text: text.slice(embed ? open - 1 : open, close + 2) };
}

function markdownAt(text, i, to) {
  let depth = 0, j = i;
  for (; j < to; j++) {
    if (text[j] === '\\') { j++; continue; }
    if (text[j] === '[') depth++;
    if (text[j] === ']' && --depth === 0) break;
  }
  if (j >= to || text[j + 1] !== '(') return null;
  let k = j + 2;
  while (text[k] === ' ' || text[k] === '\t') k++;
  let start, end;
  if (text[k] === '<') {
    const close = text.indexOf('>', k);
    if (close === -1 || close > to || text.slice(k + 1, close).includes('<')) return null;
    start = k + 1; end = close; k = close + 1;
  } else {
    let parens = 0;
    start = k;
    for (; k < to; k++) {
      const c = text[k];
      if (c === '\\') { k++; continue; }
      if (c === ' ' || c === '\t') break;
      if (c === '(') parens++;
      if (c === ')') { if (parens === 0) break; parens--; }
    }
    end = k;
  }
  while (text[k] === ' ' || text[k] === '\t') k++;
  if (text[k] === '"' || text[k] === "'" || text[k] === '(') {
    const quote = text[k] === '(' ? ')' : text[k];
    const close = text.indexOf(quote, k + 1);
    if (close === -1 || close >= to) return null;
    k = close + 1;
    while (text[k] === ' ' || text[k] === '\t') k++;
  }
  if (text[k] !== ')') return null;
  const embed = text[i - 1] === '!';
  const dest = text.slice(start, end);
  const after = k + 1;
  const linkText = text.slice(embed ? i - 1 : i, after);
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(dest)) return { after, link: null }; // external URL
  const hash = dest.indexOf('#');
  const raw = hash < 0 ? dest : dest.slice(0, hash);
  const fragment = hash < 0 ? null : dest.slice(hash);
  let spelling;
  try { spelling = decodeURIComponent(raw); } catch { return { after, link: null }; }
  return { after, link: { origin: 'body', syntax: 'md', embed, start, end: start + raw.length, spelling, fragment,
    block: fragment !== null && fragment.slice(1).startsWith('^'), text: linkText } };
}

function inline(text, from, to, out) {
  for (let i = from; i < to;) {
    const c = text[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '`') {
      let n = 0;
      while (text[i + n] === '`') n++;
      let close = -1;
      for (let s = text.indexOf('`'.repeat(n), i + n); s !== -1 && s < to; s = text.indexOf('`'.repeat(n), s + 1)) {
        if (text[s - 1] !== '`' && text[s + n] !== '`') { close = s; break; }
      }
      i = close === -1 ? i + n : close + n;
      continue;
    }
    if (text.startsWith('[[', i)) {
      const close = text.indexOf(']]', i + 2);
      const link = close !== -1 && close < to ? wikilink(text, i, close, 'body') : null;
      if (link) { out.push(link); i = close + 2; continue; }
    }
    if (c === '[') {
      const md = markdownAt(text, i, to);
      if (md) { if (md.link) out.push(md.link); i = md.after; continue; }
    }
    i++;
  }
}

// Returns every link with its exact destination span. Links inside code spans/fenced blocks are not links.
export function parse(text) {
  const links = [];
  const all = lines(text);
  let bodyFrom = 0, frontmatter = 'none';
  if (all.length && all[0].line === '---') {
    const close = all.findIndex((l, i) => i > 0 && l.line === '---');
    if (close > 0) {
      const fm = all.slice(1, close);
      bodyFrom = close + 1 < all.length ? all[close + 1].start : text.length;
      frontmatter = yamlOk(fm) ? 'ok' : 'unparseable';
      for (const { start, line } of fm) {
        if (frontmatter === 'ok') {
          // Only quoted scalars carry metadata links (ADR-0013 quotes internal wikilinks in metadata).
          for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'/g)) {
            const innerStart = start + m.index + 1;
            const inner = m[1] ?? m[2];
            for (let o = inner.indexOf('[['); o !== -1; o = inner.indexOf('[[', o + 2)) {
              const c = inner.indexOf(']]', o);
              if (c === -1) break;
              const link = wikilink(text, innerStart + o, innerStart + c, 'metadata');
              if (link) links.push({ ...link, quote: m[0][0] });
            }
          }
        } else {
          for (let o = line.indexOf('[['); o !== -1; o = line.indexOf('[[', o + 2)) {
            const c = line.indexOf(']]', o);
            if (c === -1) break;
            const link = wikilink(text, start + o, start + c, 'metadata-unparseable');
            if (link) links.push(link);
          }
        }
      }
    }
  }
  let fence = null;
  for (const { start, end, line } of lines(text, bodyFrom)) {
    if (fence) {
      const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) { fence = open[1]; continue; }
    inline(text, start, end, links);
  }
  return { frontmatter, links };
}

// ---------- resolution (ADR-0013 profile) ----------

function normalizeRelative(dir, spelling) {
  const parts = dir ? dir.split('/') : [];
  for (const segment of spelling.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(segment);
  }
  return parts.join('/');
}
const found = (f) => ({ kind: 'file', id: f.id, path: f.path });
function exact(target, files) {
  // An explicitly named existing extension wins over appending .md.
  for (const s of [target, `${target}.md`]) {
    const hit = files.filter((f) => key(f.path) === key(s));
    if (hit.length === 1) return found(hit[0]);
    if (hit.length > 1) return { kind: 'ambiguous', candidates: hit.map((f) => f.path) };
  }
  return { kind: 'missing' };
}
// files: [{ id, path }] (regular files only). spelling: decoded for Markdown, literal for wikilinks.
export function resolve(spelling, source, files) {
  if (spelling.startsWith('./') || spelling.startsWith('../')) {
    const target = normalizeRelative(dirOf(source), spelling);
    return target ? exact(target, files) : { kind: 'invalid' };
  }
  if (spelling.startsWith('/')) return exact(spelling.slice(1), files);
  if (spelling.split('/').some((s) => s === '.' || s === '..')) return { kind: 'invalid' };
  const root = exact(spelling, files);
  if (root.kind !== 'missing') return root;
  const dir = key(dirOf(source));
  for (const s of [spelling, `${spelling}.md`]) {
    const k = key(s);
    const matches = files.filter((f) => { const p = key(f.path); return p === k || p.endsWith(`/${k}`); });
    if (!matches.length) continue;
    const preferred = dir ? matches.filter((f) => key(f.path).startsWith(`${dir}/`)) : matches;
    const group = preferred.length ? preferred : matches;
    const length = (f) => f.path.normalize('NFC').length;
    const shortest = Math.min(...group.map(length));
    const best = group.filter((f) => length(f) === shortest);
    return best.length === 1 ? found(best[0]) : { kind: 'ambiguous', candidates: best.map((f) => f.path) };
  }
  return { kind: 'missing' };
}

// ---------- generation ----------

function relative(fromDir, to) {
  const a = fromDir ? fromDir.split('/') : [];
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}
const encode = (p) => p.replace(/[ %()<>#?[\]\t]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);

// New spelling that resolves back to targetId from `source` in `files`, keeping the link's style:
// Markdown stays file-relative (or root-absolute if authored with /); relative wikilinks stay relative;
// other wikilinks use the ADR-0013 basename-else-full-path rule. null when no verified spelling exists.
export function generate(link, source, targetId, files) {
  const target = files.find((f) => f.id === targetId).path;
  const resolvesBack = (spelling) => {
    let lookup = spelling;
    if (link.syntax === 'md') { try { lookup = decodeURIComponent(spelling); } catch { return false; } }
    const r = resolve(lookup, source, files);
    return r.kind === 'file' && r.id === targetId;
  };
  let options;
  if (link.syntax === 'md') {
    if (link.spelling.startsWith('/')) options = [`/${target}`];
    else {
      const rel = relative(dirOf(source), target);
      options = rel.startsWith('../') ? [rel] : link.spelling.startsWith('./') ? [`./${rel}`] : [rel, `./${rel}`];
    }
    options = options.map(encode);
  } else if (link.spelling.startsWith('./') || link.spelling.startsWith('../')) {
    const rel = relative(dirOf(source), target);
    const strict = rel.startsWith('../') ? rel : `./${rel}`;
    options = [stem(strict), strict];
  } else if (link.spelling.startsWith('/')) {
    options = [`/${stem(target)}`, `/${target}`];
  } else {
    const base = baseOf(target);
    const unique = files.filter((f) => [key(base), key(stem(base))].includes(key(baseOf(f.path)))).length === 1;
    options = [...(unique ? [stem(base), base] : []), stem(target), target];
  }
  const forbidden = link.syntax === 'wiki' ? /[|#^\n]|\[\[|\]\]/ : /\n/;
  const quoted = link.quote ? new RegExp(`[\\\\${link.quote}]`) : null;
  return options.find((o) => !forbidden.test(o) && !(quoted && quoted.test(o)) && resolvesBack(o)) ?? null;
}

// ---------- repair as a resolution diff ----------

// Q60: the file a Markdown destination names when read strictly relative to the note's own folder, as plain
// Markdown tools read it (no vault lookup, no appended .md). null for wikilinks and root-absolute spellings.
export function fileRelative(link, source, files) {
  if (link.syntax !== 'md' || link.spelling.startsWith('/')) return null;
  const target = normalizeRelative(dirOf(source), link.spelling);
  const hit = target ? files.filter((f) => key(f.path) === key(target)) : [];
  return hit.length === 1 ? hit[0].id : null;
}
// What a link names. Review B3: a Markdown destination Notes' lookup calls invalid (interior dot segments such as
// `Sub/../B.md`) still names a file for plain Markdown tools, so it is treated as that file-relative target.
export function target(link, source, files) {
  const r = resolve(link.spelling, source, files);
  if (r.kind !== 'invalid') return r;
  const id = fileRelative(link, source, files);
  return id ? found(files.find((f) => f.id === id)) : r;
}
// Does `link` in `source` name file `id`, and (Q60) is it still a correct file-relative path if it was one at the move?
export function reaches(link, source, files, id, relative) {
  const r = target(link, source, files);
  return r.kind === 'file' && r.id === id && (!relative || fileRelative(link, source, files) === id);
}

// Splice new destinations into a note and re-parse it: same links in the same order, and every rewritten one names its
// target. null when that self-check fails, so the caller lists the links instead (review N2).
function splice(note, links, splices, files) {
  let body = note.body;
  for (const s of [...splices].sort((a, b) => b.start - a.start)) body = body.slice(0, s.start) + s.spelling + body.slice(s.end);
  const rewritten = parse(body).links;
  const verified = rewritten.length === links.length && splices.every((s) => {
    const r = target(rewritten[s.index], note.path, files);
    return r.kind === 'file' && r.id === s.target;
  });
  return verified ? body : null;
}
const unrepairable = (link, note, blocked) => (link.block ? 'block-reference-unsupported'
  : link.origin === 'metadata-unparseable' ? 'unparseable-frontmatter' : blocked.get(note.id) ?? null);

// before/after: [{ id, path }] regular files. notes: [{ id, revision, before, after, body }] (paths of the note itself).
// blocked: Map(noteId -> reason) for notes whose affected links must be listed, not rewritten.
// A link is rewritten only if it resolved to a file before and would resolve elsewhere (or nowhere) after, or if it
// was a correct file-relative Markdown path (Q60) and would no longer be one.
// pinned: Map(noteId -> Set(link start)) of links recorded by a pending outside-move suggestion (Q65 rule 3): never
// rewritten; listed `pending-outside-move` when the move would rewrite them or change what they name.
// q60: false only for the `no-q60` negative control.
export function planRepair({ before, after, notes, blocked = new Map(), pinned = new Map(), q60 = true }) {
  const edits = [], review = [], rewrite = [];
  let repaired = 0, affected = 0;
  for (const note of notes) {
    const splices = [];
    const links = parse(note.body).links;
    const pins = pinned.get(note.id);
    links.forEach((link, index) => {
      if (link.spelling === '') return; // same-note fragment
      const was = target(link, note.before, before);
      const now = target(link, note.after, after);
      const relativeWas = fileRelative(link, note.before, before), relativeNow = fileRelative(link, note.after, after);
      // missing/ambiguous/invalid before: leave alone
      const changed = was.kind === 'file' && !(now.kind === 'file' && now.id === was.id && (!q60 || relativeWas !== was.id || relativeNow === was.id));
      const item = { note: note.after, link: link.text };
      if (pins?.has(link.start)) {
        if (changed || was.kind !== now.kind || was.id !== now.id || relativeWas !== relativeNow) {
          affected++;
          review.push({ ...item, reason: 'pending-outside-move' });
        }
        return;
      }
      if (!changed) return;
      affected++;
      const reason = unrepairable(link, note, blocked);
      if (reason) return review.push({ ...item, reason });
      const spelling = generate(link, note.after, was.id, after);
      if (spelling === null) return review.push({ ...item, reason: 'no-verified-spelling' });
      splices.push({ ...item, index, start: link.start, end: link.end, spelling, target: was.id });
    });
    if (!splices.length) continue;
    const body = splice({ ...note, path: note.after }, links, splices, after);
    if (body === null) {
      for (const s of splices) review.push({ note: s.note, link: s.link, reason: 'no-verified-spelling' });
      continue;
    }
    edits.push({ id: note.id, body, count: splices.length });
    rewrite.push(...splices.map((s) => ({ note: s.note, link: s.link })));
    repaired += splices.length;
  }
  return { edits, review, rewrite, repaired, affected };
}

// ---------- retarget from the outside-move record (Q65) ----------

// A recorded link as planRecorded sees it: { path (recorded note path), start, spelling, text, relative (file-relative-
// correct at the move), note: { id, path, body, current } | null, target: file id | null, stop: reason | null }.
// note.current: the note is still at its recorded content revision, so the link is exactly at `start`. target: the file
// the link was written for, after following outside-move pairings. stop: why this retarget may not rewrite it.

// The current links an item stands for that do not name its target yet. Unchanged note: the link at the recorded span.
// Changed note (supervisor G4): every link with the recorded spelling.
export function outstanding(item, files, links = parse(item.note.body).links) {
  const ok = (l) => item.target !== null && reaches(l, item.note.path, files, item.target, item.relative);
  if (!item.note.current) return links.filter((l) => l.spelling === item.spelling && !ok(l));
  const link = links.find((l) => l.start === item.start && l.spelling === item.spelling);
  if (!link) throw new Error(`recorded link not at its span in ${item.note.path}`);
  return ok(link) ? [] : [link];
}

// Every item ends `rewritten`, `correct`, `gone` (a changed note no longer has the spelling) or `listed` (outcomes[i]).
// Rewrites only use exact recorded spans in notes at their recorded revision.
export function planRecorded({ files, items, blocked = new Map() }) {
  const review = [], outcomes = [], listed = new Set(), parsed = new Map(), splices = new Map();
  const list = (i, note, link, reason) => {
    outcomes[i] = 'listed';
    const k = `${note} ${link.start ?? link.text} ${reason}`;
    if (!listed.has(k)) { listed.add(k); review.push({ note, link: link.text, reason }); }
  };
  items.forEach((item, i) => {
    // No dedupe: each item without a note is its own recorded link (two removed notes may share a path and offset).
    if (!item.note) { outcomes[i] = 'listed'; return review.push({ note: item.path, link: item.text, reason: item.stop }); }
    const { note } = item;
    if (!parsed.has(note.id)) parsed.set(note.id, parse(note.body).links);
    const links = parsed.get(note.id);
    const wrong = outstanding(item, files, links);
    if (!note.current) {
      if (!wrong.length) outcomes[i] = links.some((l) => l.spelling === item.spelling) ? 'correct' : 'gone';
      for (const l of wrong) list(i, note.path, l, 'note-changed-since-move');
      return;
    }
    if (!wrong.length) { outcomes[i] = 'correct'; return; }
    const link = wrong[0];
    const reason = item.stop ?? unrepairable(link, note, blocked);
    if (reason) return list(i, note.path, link, reason);
    const spelling = generate(link, note.path, item.target, files);
    if (spelling === null) return list(i, note.path, link, 'no-verified-spelling');
    if (!splices.has(note.id)) splices.set(note.id, { note, list: [] });
    const own = splices.get(note.id).list;
    if (!own.some((s) => s.start === link.start)) {
      own.push({ i: [i], index: links.indexOf(link), start: link.start, end: link.end, spelling, target: item.target, link: link.text });
    } else own.find((s) => s.start === link.start).i.push(i);
  });
  const edits = [], rewrite = [];
  let repaired = 0;
  for (const { note, list: own } of splices.values()) {
    const body = splice(note, parsed.get(note.id), own, files);
    if (body === null) {
      for (const s of own) for (const i of s.i) list(i, note.path, { start: s.start, text: s.link }, 'no-verified-spelling');
      continue;
    }
    for (const s of own) for (const i of s.i) outcomes[i] = 'rewritten';
    edits.push({ id: note.id, body, count: own.length });
    rewrite.push(...own.map((s) => ({ note: note.path, link: s.link })));
    repaired += own.length;
  }
  return { edits, review, rewrite, repaired, outcomes };
}
