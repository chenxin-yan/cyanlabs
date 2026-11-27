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
function fileRelative(link, source, files) {
  if (link.syntax !== 'md' || link.spelling.startsWith('/')) return null;
  const target = normalizeRelative(dirOf(source), link.spelling);
  const hit = target ? files.filter((f) => key(f.path) === key(target)) : [];
  return hit.length === 1 ? hit[0].id : null;
}

// before/after: [{ id, path }] regular files. notes: [{ id, revision, before, after, body }] (paths of the note itself).
// blocked: Map(noteId -> reason) for notes whose affected links must be listed, not rewritten.
// A link is rewritten only if it resolved to a file before and would resolve elsewhere (or nowhere) after, or if it
// was a correct file-relative Markdown path (Q60) and would no longer be one.
// recorded (retarget only, Q59): { target, notes: [{ note, revision, links: [{ start, spelling }] }] }. Only those links
// are rewritten, and only in notes still at the recorded revision; anything else the diff finds is listed for review.
export function planRepair({ before, after, notes, blocked = new Map(), recorded = null }) {
  const edits = [], review = [], rewrite = [];
  let repaired = 0, affected = 0;
  for (const note of notes) {
    const splices = [];
    const links = parse(note.body).links;
    const keeps = (link, id) => {
      const now = resolve(link.spelling, note.after, after);
      return now.kind === 'file' && now.id === id
        && (fileRelative(link, note.before, before) !== id || fileRelative(link, note.after, after) === id);
    };
    const record = recorded?.notes.find((r) => r.note === note.id);
    const proven = record?.revision === note.revision ? record.links : [];
    links.forEach((link, index) => {
      if (link.spelling === '') return; // same-note fragment
      const was = resolve(link.spelling, note.before, before);
      const changed = was.kind === 'file' && !keeps(link, was.id); // missing/ambiguous/invalid before: leave alone
      const item = { note: note.after, link: link.text };
      let target = was.id;
      if (recorded) {
        if (!proven.some((r) => r.start === link.start && r.spelling === link.spelling)) {
          if (changed) {
            affected++;
            review.push({ ...item, reason: record && record.revision !== note.revision ? 'note-changed-since-move' : 'not-recorded-at-move' });
          }
          return;
        }
        target = recorded.target;
        if (keeps(link, target)) return;
      } else if (!changed) return;
      affected++;
      if (link.block) return review.push({ ...item, reason: 'block-reference-unsupported' });
      if (link.origin === 'metadata-unparseable') return review.push({ ...item, reason: 'unparseable-frontmatter' });
      if (blocked.has(note.id)) return review.push({ ...item, reason: blocked.get(note.id) });
      const spelling = generate(link, note.after, target, after);
      if (spelling === null) return review.push({ ...item, reason: 'no-verified-spelling' });
      splices.push({ ...item, index, start: link.start, end: link.end, spelling, target });
    });
    if (!splices.length) continue;
    let body = note.body;
    for (const s of [...splices].sort((a, b) => b.start - a.start)) body = body.slice(0, s.start) + s.spelling + body.slice(s.end);
    // Self-check: same links in the same order, and every rewritten one now resolves to its original target.
    // A note that fails it is listed, not rewritten (review N2).
    const rewritten = parse(body).links;
    const verified = rewritten.length === links.length && splices.every((s) => {
      const r = resolve(rewritten[s.index].spelling, note.after, after);
      return r.kind === 'file' && r.id === s.target;
    });
    if (!verified) {
      for (const s of splices) review.push({ note: s.note, link: s.link, reason: 'no-verified-spelling' });
      continue;
    }
    edits.push({ id: note.id, body, count: splices.length });
    rewrite.push(...splices.map((s) => ({ note: s.note, link: s.link })));
    repaired += splices.length;
  }
  return { edits, review, rewrite, repaired, affected };
}
