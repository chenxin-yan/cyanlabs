import { fixtures } from './fixtures.mjs';
import { makeEditor, displayMode, previewStatus } from './editor.mjs';
import { openDraft, dirty, beginSave, commit, acknowledge, observe, reconcile } from './model.mjs';

const $ = id => document.getElementById(id);
const prefix = 'OS-PROTOTYPE-markdown-v1-';
let hub, state, view, drafts = {}, timer, composition = false, online = true, storageOk = true;
let sourceMode = false, reviewed = false, index = 'ready', held = [];
const log = [];
function note(message) { log.unshift(message); log.length = Math.min(log.length, 30); $('log').textContent = log.join('\n'); }
function readStored(key, fallback) {
  try { return JSON.parse(localStorage.getItem(prefix + key)) || fallback; }
  catch { storageOk = false; return fallback; }
}
function persist() {
  if (state) drafts[state.path] = structuredClone(state);
  try {
    if ($('storage-failure').checked) throw new Error('simulated storage refusal');
    localStorage.setItem(prefix + 'drafts', JSON.stringify(drafts));
    if (state) localStorage.setItem(prefix + 'active', JSON.stringify(state.path));
    storageOk = true;
  } catch { storageOk = false; }
  $('storage-status').textContent = storageOk ? 'Draft retained on this device (scratch browser storage).' : 'Draft is memory-only: storage failed. Export it before leaving; autosave is paused.';
  return storageOk;
}
function saveHub() {
  // Scratch localStorage stands in for the mock server, not production durable acceptance.
  try { localStorage.setItem(prefix + 'hub', JSON.stringify(hub)); }
  catch { note('Mock-server storage failed; reload durability is unverified.'); }
}
function freshHub() { return { files: Object.fromEntries(Object.entries(fixtures).map(([path, text]) => [path, { revision: 1, text }])), operations: {} }; }
function replaceEditorText(text) {
  if (view.state.sliceDoc() !== text) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
}
function open(path) {
  clearTimeout(timer);
  if (state) persist();
  view?.destroy();
  state = openDraft(path, hub.files[path], drafts[path]);
  if (dirty(state) && !state.pause) state.pause = 'review';
  composition = false; reviewed = false;
  view = makeEditor($('editor'), state.draft, text => {
    state.draft = text; reviewed = false; persist(); render(); schedule();
  }, active => { composition = active; render(); if (active) clearTimeout(timer); else schedule(); });
  view.dispatch({ effects: displayMode.of({ source: sourceMode }) });
  $('files').value = path;
  persist(); render();
}
function render() {
  const isDirty = dirty(state), pending = !!state.pending;
  let status = pending ? (state.pause === 'uncertain' ? 'Outcome unknown — writes stopped' : 'Saving submitted snapshot…')
    : state.pause ? 'Paused: ' + state.pause : isDirty ? 'Unsaved edits' : 'Saved at revision ' + state.base.revision;
  if (!online) status += ' · offline';
  if (composition) status += ' · composing, not submitting';
  $('save-status').textContent = status;
  $('index-status').textContent = 'Notes index: ' + index + (index !== 'ready' ? ' — accepted saves remain saved.' : ' (simulated)');
  const info = previewStatus(view);
  $('mode-status').textContent = info.reason || (sourceMode ? 'Source mode: original text, no conversion.' : 'Live preview: select a line to reveal its source. Frontmatter stays raw.');
  $('save').disabled = !online || composition || !storageOk || pending || !!state.pause || !isDirty;
  $('reconcile').disabled = !online || (!state.pause && !pending);
  $('resume').disabled = !online || pending || !['review', 'rejected'].includes(state.pause);
  $('review').disabled = pending;
  $('keep').disabled = !reviewed || pending || !online || !hub.files[state.path];
  $('discard').disabled = pending || !hub.files[state.path];
  $('release').disabled = !held.length;
  $('raw').textContent = state.draft;
  $('accepted').textContent = hub.files[state.path]?.text ?? '(deleted)';
  $('revision').textContent = 'Edit base ' + state.base.revision + '; accepted ' + (hub.files[state.path]?.revision ?? 'deleted');
  $('pending').textContent = state.pending ? JSON.stringify(state.pending, null, 2) : 'None';
  $('counts').textContent = new TextEncoder().encode(state.draft).length + ' UTF-8 bytes; ' + Object.keys(hub.operations).length + ' mock operations';
  $('newline').textContent = 'CRLF: ' + (state.draft.match(/\r\n/g)?.length || 0) + '; lone LF: ' + (state.draft.match(/(?<!\r)\n/g)?.length || 0) + '; BOM: ' + state.draft.startsWith('\ufeff');
}
function schedule() {
  clearTimeout(timer);
  if (online && !composition && storageOk && dirty(state) && !state.pending && !state.pause) timer = setTimeout(save, 750);
}
function save() {
  clearTimeout(timer);
  if (!online || composition || !storageOk || view.composing) return;
  const target = state;
  const request = beginSave(target, crypto.randomUUID());
  if (!request) return;
  if (!persist()) { target.pending = null; target.pause = 'review'; render(); return; }
  note('Submitted ' + request.id + ' against revision ' + request.revision);
  const mode = $('response').value;
  const outcome = mode === 'reject' ? { kind: 'rejected' } : commit(hub, request);
  if (mode === 'reject') hub.operations[request.id] = outcome;
  if ($('index-failure').checked) index = 'failed';
  saveHub();
  const deliver = () => {
    // Reopening clones retained state; a delayed response must use the latest draft, not its old closure.
    const target = state.path === request.path ? state : drafts[request.path];
    if (target?.pending?.id !== request.id) return;
    if (mode === 'lost') {
      target.pause = 'uncertain';
      note('Response lost: simulated 30 s timeout, compressed to 250 ms. No retry.');
    } else {
      acknowledge(target, request.id, outcome);
      observe(target, hub.files[target.path]);
      note('Response: ' + outcome.kind + '. Newer typing was not cleared.');
    }
    drafts[target.path] = structuredClone(target);
    if (state === target) replaceEditorText(target.draft);
    persist();
    if (state === target) { render(); if (mode !== 'lost') schedule(); }
  };
  if ($('hold').checked) held.push(deliver);
  else setTimeout(deliver, 250);
  render();
}
function reconcileNow() {
  clearTimeout(timer);
  reconcile(state, hub);
  replaceEditorText(state.draft);
  persist(); render();
  note(state.pending ? 'Original operation still unknown. No resubmission.' : 'Checked original operation and current accepted revision. Resume is deliberate.');
}
function exportDraft() {
  const blob = new Blob([new TextEncoder().encode(state.draft)], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = 'PROTOTYPE-' + state.path.split('/').at(-1); link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
for (const path of Object.keys(fixtures)) {
  const option = document.createElement('option'); option.value = path; option.textContent = path; $('files').append(option);
}
$('files').onchange = event => open(event.target.value);
$('source').onchange = event => { sourceMode = event.target.checked; view.dispatch({ effects: displayMode.of({ source: sourceMode }) }); render(); };
$('save').onclick = save;
$('reconcile').onclick = reconcileNow;
$('resume').onclick = () => { state.pause = ''; observe(state, hub.files[state.path]); replaceEditorText(state.draft); persist(); render(); schedule(); };
$('review').onclick = () => { reviewed = structuredClone(hub.files[state.path]); $('comparison').open = true; render(); note('Review draft and accepted text below before deliberately replacing either.'); };
$('keep').onclick = () => {
  clearTimeout(timer);
  state.base = reviewed; state.pause = ''; reviewed = false;
  persist(); render(); save();
};
$('discard').onclick = () => {
  if (!confirm('Discard this local draft and load the current accepted note?')) return;
  state.base = structuredClone(hub.files[state.path]); state.draft = state.base.text; state.pause = '';
  replaceEditorText(state.draft); persist(); render();
};
$('export').onclick = exportDraft;
$('release').onclick = () => { held.shift()?.(); render(); };
$('external').onclick = () => {
  const previous = hub.files[state.path];
  hub.files[state.path] = { revision: (previous?.revision || state.base.revision) + 1, text: (previous?.text || '') + '\nEdit from another device.\n' };
  saveHub(); note('Another device committed a newer revision. Click Refresh to observe it.'); render();
};
$('delete').onclick = () => { delete hub.files[state.path]; saveHub(); note('Another device deleted the accepted note.'); render(); };
$('refresh').onclick = () => {
  if (!online) return;
  observe(state, hub.files[state.path]); replaceEditorText(state.draft); persist(); render();
};
$('offline').onchange = event => {
  online = !event.target.checked; clearTimeout(timer);
  if (!online && dirty(state) && !state.pending) state.pause = state.pause || 'review';
  if (online) {
    if (!state.pending) observe(state, hub.files[state.path]);
    if (dirty(state) && !state.pause) state.pause = 'review';
    replaceEditorText(state.draft);
  }
  persist(); render();
};
$('storage-failure').onchange = () => { clearTimeout(timer); persist(); render(); if (storageOk) schedule(); };
$('reload').onclick = () => { clearTimeout(timer); persist(); location.reload(); };
$('reset').onclick = () => {
  if (!confirm('Wipe ALL scratch notes and drafts in this prototype?')) return;
  localStorage.removeItem(prefix + 'drafts'); localStorage.removeItem(prefix + 'hub'); location.reload();
};
$('index-ready').onclick = () => { index = 'ready'; render(); note('Index recovered without repeating a note write.'); };

const scenarios = {
  'Exact source': 'Open Mixed newlines. Edit only THIS, then inspect the byte/newline counts and export. Switch source/live preview and undo: no whole-document serialization.',
  'Typing during save': 'Enable Hold response. Edit a sentence, click Save now, then type more. Release response. Only the submitted snapshot is acknowledged; newer typing remains unsaved.',
  'Conflict': 'Go offline and edit. Commit an external edit. Return online, then Review current. Export, discard, or deliberately keep your draft against the reviewed revision; nothing merges silently.',
  'Lost response': 'Choose Lose response, then edit and Save now. Use Reconcile original operation. A new operation must not be submitted just to discover the first outcome.',
  'Index failure': 'Enable Index fails, edit and save. Saved must stay saved. Recover index and check the operation count did not increase.',
  'Draft recovery': 'Go offline, type, then Reload prototype. The text returns paused for review, not as a queued write. Repeat with Storage fails: the warning must say memory-only.',
  'Unsafe content': 'Open Hostile and Remote resources. Inspect source fallback and blocked placeholders. No authored HTML, script, iframe or remote image is loaded. Export remains a text download.',
};
for (const [name, instructions] of Object.entries(scenarios)) {
  const button = document.createElement('button'); button.textContent = name;
  button.onclick = () => { $('walkthrough').textContent = instructions; };
  $('scenarios').append(button);
}
hub = readStored('hub', freshHub()); drafts = readStored('drafts', {});
const activePath = readStored('active', Object.keys(fixtures)[0]);
open(Object.hasOwn(fixtures, activePath) ? activePath : Object.keys(fixtures)[0]);
$('walkthrough').textContent = scenarios['Exact source'];
// Small observation surface for the disposable browser checks, not a production API.
window.spike = { get state() { return state; }, get hub() { return hub; }, get view() { return view; }, open, save, reconcileNow, exportDraft };
