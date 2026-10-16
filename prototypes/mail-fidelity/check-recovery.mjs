import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('./recovery.html', import.meta.url), 'utf8');
const { initial, reduce } = runInNewContext(html.match(/<script id="model">([\s\S]*?)<\/script>/)[1] + '\n({ initial, reduce })', { structuredClone });
const step = (s, ...actions) => actions.reduce((state, action) => reduce(state, ...(Array.isArray(action) ? action : [action])), s);

let s = step(initial(), ['edit', 'submitted'], 'save', ['edit', 'newer'], 'ack');
assert.equal(s.provider.text, 'submitted');
assert.equal(s.writers.A.text, 'newer');
assert.equal(s.writers.A.dirty, true);

s = step(initial(), 'save', ['writer', 'B'], 'send');
assert.equal(s.operation.writer, 'A');
assert.equal(s.operation.kind, 'save');
s = step(s, 'ack', 'save', 'inspect', 'save');
assert.equal(s.writers.B.phase, 'conflict');
assert.equal(s.operation, null);

for (const kind of ['save', 'send']) {
  for (const outcome of ['lostAccepted', 'lostUnknown']) {
    s = step(initial(), ['edit', 'keep me'], kind, outcome, ['edit', 'newer text'], 'inspect', kind);
    assert.equal(s.operation.uncertain, true);
    assert.equal(s.operation.text, 'keep me');
    assert.equal(s.writers.A.text, 'newer text');
    assert.equal(s.writers.A.phase, 'uncertain');
    assert.equal(s.provider.sent.length, kind === 'send' && outcome === 'lostAccepted' ? 1 : 0);
  }
}
for (const event of ['external', 'delete', 'unsupported']) {
  s = step(initial(), ['edit', 'keep me'], event, 'save', 'inspect', 'send');
  assert.equal(s.operation, null);
  assert.equal(s.writers.A.text, 'keep me');
}
s = step(initial(), ['edit', 'detached'], 'save', 'remove', 'ack', 'save');
assert.equal(s.connected, false);
assert.equal(s.writers.A.phase, 'detached');
assert.equal(s.writers.A.text, 'detached');
assert.equal(s.operation, null);

s = step(initial(), 'save', 'external', 'ack');
assert.equal(s.provider.text, initial().provider.text, 'Expose the external-client race ceiling, not invented CAS');
console.log('PASS: newer typing, OS writer gate, Gmail handoff without resubmission after conflict/uncertainty/deletion/unsupported content, account removal, external race. Model only; no Gmail or browser safety claim.');
