import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { EditorState } from '@codemirror/state';
import { fixtures } from './fixtures.mjs';
import { openDraft, dirty, beginSave, commit, acknowledge, observe, reconcile } from './model.mjs';

let checks = 0;
const pass = label => { checks++; console.log('PASS ' + label); };
const mixed = fixtures['Mixed newlines.md'];
assert.notEqual(EditorState.create({ doc: mixed }).sliceDoc(), mixed);
pass('negative control: default CodeMirror newline handling changes mixed source');
const directory = mkdtempSync(tmpdir() + '/markdown-byte-probe-');
try {
  for (const [path, text] of Object.entries(fixtures)) {
    const state = EditorState.create({ doc: text, extensions: [EditorState.lineSeparator.of('\n')] });
    assert.equal(state.sliceDoc(), text);
    const at = text.indexOf('\n') + 1;
    const edited = state.update({ changes: { from: at, insert: 'INSERTED' } }).state.sliceDoc();
    const expected = text.slice(0, at) + 'INSERTED' + text.slice(at);
    writeFileSync(directory + '/actual.md', edited);
    writeFileSync(directory + '/expected.md', expected);
    assert.deepEqual(readFileSync(directory + '/actual.md'), readFileSync(directory + '/expected.md'));
    pass('no-op and local edit preserve UTF-8 bytes: ' + path);
  }
  let state = EditorState.create({ doc: mixed, extensions: [EditorState.lineSeparator.of('\n')] });
  const cr = mixed.indexOf('\r');
  state = state.update({ changes: { from: cr, insert: 'near CR' } }).state;
  assert.equal(state.sliceDoc(), mixed.slice(0, cr) + 'near CR' + mixed.slice(cr));
  pass('edit immediately before retained CR preserves the mixed separators and BOM');
} finally { rmSync(directory, { recursive: true }); }
const newHub = () => ({ files: { note: { revision: 1, text: 'original' } }, operations: {} });
{
  const hub = newHub(), state = openDraft('note', hub.files.note);
  assert.equal(beginSave(state, 'no-op'), null);
  state.draft = 'submitted'; const request = beginSave(state, 'one');
  state.draft = 'newer typing'; assert.equal(beginSave(state, 'two'), null);
  acknowledge(state, request.id, commit(hub, request));
  assert.equal(state.draft, 'newer typing'); assert.equal(state.base.text, 'submitted'); assert.ok(dirty(state));
  pass('opening does not save; only one request; acknowledgement preserves newer typing');
}
{
  const hub = newHub(), state = openDraft('note', hub.files.note);
  state.draft = 'committed'; const request = beginSave(state, 'lost'); commit(hub, request);
  state.pause = 'uncertain'; state.draft += ' plus newer typing';
  const restored = openDraft('note', hub.files.note, JSON.parse(JSON.stringify(state)));
  assert.equal(restored.pause, 'uncertain'); reconcile(restored, hub);
  assert.equal(restored.base.revision, 2); assert.equal(restored.draft, state.draft); assert.equal(restored.pause, 'review');
  assert.equal(Object.keys(hub.operations).length, 1);
  pass('lost response and reload recover the same operation without replay');
}
{
  const hub = newHub(), state = openDraft('note', hub.files.note);
  state.draft = 'local'; const request = beginSave(state, 'never-seen'); state.pause = 'uncertain';
  reconcile(state, hub); assert.equal(state.pending.id, request.id); assert.equal(state.pause, 'uncertain');
  assert.equal(beginSave(state, 'retry'), null);
  pass('absent operation is not proof of rejection and cannot be resubmitted');
}
{
  const hub = newHub(), state = openDraft('note', hub.files.note);
  state.draft = 'local'; hub.files.note = { revision: 2, text: 'external' };
  observe(state, hub.files.note); assert.equal(state.pause, 'conflict'); assert.equal(state.draft, 'local');
  state.base = structuredClone(hub.files.note); state.pause = '';
  const request = beginSave(state, 'reviewed'); hub.files.note = { revision: 3, text: 'another external edit' };
  acknowledge(state, request.id, commit(hub, request));
  assert.equal(state.pause, 'conflict'); assert.equal(hub.files.note.text, 'another external edit');
  delete hub.files.note; const restored = openDraft('note', undefined, state);
  assert.equal(restored.draft, 'local'); assert.equal(restored.pause, 'conflict');
  pass('changed/deleted base preserves draft; another edit after review still conflicts');
}
console.log(checks + ' bounded model/source checks passed. Browser and actual-device behavior are separate.');
