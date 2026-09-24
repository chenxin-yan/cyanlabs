import { EditorState, StateField, StateEffect } from '@codemirror/state';
import { EditorView, Decoration, WidgetType, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { parser, Table, TaskList } from '@lezer/markdown';
import { references, raster } from './fixtures.mjs';

const wiki = {
  defineNodes: ['WikiLink', 'WikiEmbed'],
  parseInline: [{
    name: 'Wiki', before: 'Link',
    parse(cx, next, pos) {
      if (next !== 91 && next !== 33) return -1;
      const match = /^!?\[\[[^\]\r\n]+\]\]/.exec(cx.slice(pos, cx.end));
      return match ? cx.addElement(cx.elt(next === 33 ? 'WikiEmbed' : 'WikiLink', pos, pos + match[0].length)) : -1;
    },
  }],
};
const extensions = [Table, TaskList, wiki];
const markdownParser = parser.configure(extensions);
export const displayMode = StateEffect.define();

function bodyOf(text) {
  const start = text.startsWith('\ufeff') ? 1 : 0;
  if (!/^---\r?\n/.test(text.slice(start))) return { offset: start, body: text.slice(start) };
  const closing = /\n---(?:\r?\n|$)/g;
  closing.lastIndex = start + 3;
  const match = closing.exec(text);
  if (!match) return { offset: text.length, body: '', reason: 'Unclosed frontmatter: edit the original source.' };
  const offset = match.index + match[0].length;
  return { offset, body: text.slice(offset) };
}

export function inspect(text) {
  const result = bodyOf(text);
  if (result.reason || text.length > 65536) return { ...result, reason: result.reason || 'Over the 64 KiB live-preview spike limit; source editing remains available.' };
  const tree = markdownParser.parse(result.body);
  let reason = '';
  tree.iterate({ enter(node) {
    if (/^(FencedCode|CodeBlock|InlineCode)$/.test(node.name)) return false;
    if (/HTML|Comment|LinkReference/.test(node.name)) reason = 'HTML, comments or reference definitions: source fallback in this spike.';
    if (node.name === 'Paragraph') {
      const value = result.body.slice(node.from, node.to);
      if (/\$|\[\^|\[!|%%|(?:^|\s)\^[\w-]+|#\^|==/.test(value)) reason = 'Math, callouts, footnotes, highlights or block references: source fallback.';
    }
  } });
  return { ...result, tree, reason };
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

class Preview extends WidgetType {
  constructor(kind, label, target = '') { super(); this.kind = kind; this.label = label; this.target = target; }
  eq(other) { return this.kind === other.kind && this.label === other.label && this.target === other.target; }
  ignoreEvent() { return false; }
  toDOM() {
    const node = element('span', undefined, 'preview-widget');
    if (this.kind === 'image' && this.target === 'pixel.png') {
      const image = element('img'); image.src = raster; image.alt = this.label; image.width = 96; image.height = 48;
      node.append(image, element('small', 'Local PNG fixture'));
    } else if (this.kind === 'embed' && references[this.target]) {
      node.append(element('strong', this.target), element('span', references[this.target].excerpt, 'excerpt'));
    } else {
      let label = this.label;
      if (this.kind === 'image' || this.kind === 'embed') label = 'Not rendered: ' + this.target;
      if (/^(?:javascript|data|file|vbscript):/i.test(this.target)) label = 'Blocked destination: ' + this.target;
      node.append(element('span', label));
      node.title = this.target;
    }
    // No authored URL is installed as href/src. Selecting the line reveals the exact source.
    return node;
  }
}
class TablePreview extends WidgetType {
  constructor(rows) { super(); this.rows = rows; }
  eq(other) { return JSON.stringify(this.rows) === JSON.stringify(other.rows); }
  ignoreEvent() { return false; }
  toDOM() {
    const table = element('table', undefined, 'note-table');
    this.rows.forEach((cells, index) => {
      const row = element('tr');
      for (const cell of cells) row.append(element(index ? 'td' : 'th', cell));
      table.append(row);
    });
    return table;
  }
}

function decorate(state, source, composing) {
  const text = state.sliceDoc(), info = inspect(text), ranges = [];
  if (source || composing || info.reason) return { ...info, decorations: Decoration.none };
  const offset = info.offset;
  const active = (from, to) => state.selection.ranges.some(range =>
    state.doc.lineAt(range.from).from <= to && state.doc.lineAt(range.to).to >= from);
  const mark = (from, to, className) => { if (to > from) ranges.push(Decoration.mark({ class: className }).range(from, to)); };
  const hide = (from, to) => { if (to > from) ranges.push(Decoration.replace({}).range(from, to)); };
  if (offset) mark(0, offset, 'metadata');
  // ponytail: full synchronous parse per update, bounded to 64 KiB; production must measure incremental parsing.
  info.tree.iterate({ enter(node) {
    const from = node.from + offset, to = node.to + offset, name = node.name;
    const raw = text.slice(from, to), editing = active(from, to);
    if (/^ATXHeading/.test(name)) mark(from, to, 'heading heading-' + name.at(-1));
    if (/^(Emphasis|StrongEmphasis|InlineCode|FencedCode|CodeBlock|Blockquote)$/.test(name)) mark(from, to, 'md-' + name);
    if (name === 'InlineCode' || name === 'FencedCode' || name === 'CodeBlock') return false;
    if (!editing && /^(HeaderMark|EmphasisMark|QuoteMark)$/.test(name)) hide(from, to);
    if (name === 'TaskMarker' && !editing) {
      ranges.push(Decoration.replace({ widget: new Preview('text', raw.toLowerCase() === '[x]' ? '☑' : '☐') }).range(from, to));
    }
    if (name === 'Table' && !editing) {
      const rows = [];
      for (let row = node.node.firstChild; row; row = row.nextSibling) {
        if (row.name !== 'TableHeader' && row.name !== 'TableRow') continue;
        const cells = [];
        for (let cell = row.firstChild; cell; cell = cell.nextSibling) {
          if (cell.name === 'TableCell') cells.push(info.body.slice(cell.from, cell.to).trim());
        }
        rows.push(cells);
      }
      ranges.push(Decoration.replace({ widget: new TablePreview(rows), block: true }).range(from, to));
      return false;
    }
    if (name === 'WikiLink' || name === 'WikiEmbed') {
      if (!editing) {
        const [target, label] = raw.slice(name === 'WikiEmbed' ? 3 : 2, -2).split('|');
        ranges.push(Decoration.replace({ widget: new Preview(name === 'WikiEmbed' ? 'embed' : 'link', label || target, target) }).range(from, to));
      }
      return false;
    }
    if (name === 'Image' || name === 'Link') {
      const url = node.node.getChild('URL');
      if (url && !editing) {
        const target = info.body.slice(url.from, url.to).replace(/^<|>$/g, '');
        const label = /^!?\[([^\]]*)\]/.exec(raw)?.[1] || target;
        ranges.push(Decoration.replace({ widget: new Preview(name === 'Image' ? 'image' : 'link', label, target) }).range(from, to));
      }
      return false;
    }
  } });
  return { ...info, decorations: Decoration.set(ranges, true) };
}
const previewField = StateField.define({
  create(state) { return { source: false, composing: false, ...decorate(state, false, false) }; },
  update(value, tr) {
    let { source, composing } = value;
    for (const effect of tr.effects) if (effect.is(displayMode)) { source = effect.value.source ?? source; composing = effect.value.composing ?? composing; }
    if (!tr.docChanged && !tr.selection && !tr.effects.length) return value;
    return { source, composing, ...decorate(tr.state, source, composing) };
  },
  provide: field => EditorView.decorations.from(field, value => value.decorations),
});
export function makeEditor(parent, text, changed, composition) {
  return new EditorView({ parent, state: EditorState.create({
    doc: text,
    extensions: [
      EditorState.lineSeparator.of('\n'), history(), keymap.of([...defaultKeymap, ...historyKeymap]),
      markdown({ extensions, addKeymap: false, pasteURLAsLink: false, completeHTMLTags: false }),
      previewField, EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': 'Note Markdown editor', spellcheck: 'true' }),
      EditorView.updateListener.of(update => { if (update.docChanged) changed(update.state.sliceDoc()); }),
      EditorView.domEventHandlers({
        compositionstart(_event, view) { view.dispatch({ effects: displayMode.of({ composing: true }) }); composition(true); },
        compositionend(_event, view) { setTimeout(() => { view.dispatch({ effects: displayMode.of({ composing: false }) }); composition(false); }, 0); },
      }),
    ],
  }) });
}
export function previewStatus(view) { return view.state.field(previewField); }
