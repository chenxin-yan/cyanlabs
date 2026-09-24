// Disposable protocol model. Revisions and the operation ledger simulate Notes/Sync.
export function openDraft(path, accepted, retained) {
  const state = retained ? structuredClone(retained) : {
    path, base: structuredClone(accepted), draft: accepted.text, pending: null, pause: '',
  };
  if (state.pending) state.pause = 'uncertain';
  else if (!accepted || state.base.revision !== accepted.revision) {
    if (dirty(state)) state.pause = 'conflict';
    else if (accepted) { state.base = structuredClone(accepted); state.draft = accepted.text; }
    else state.pause = 'deleted';
  }
  return state;
}
export const dirty = state => state.draft !== state.base.text;
export function beginSave(state, id) {
  if (!dirty(state) || state.pending || state.pause) return null;
  state.pending = { id, path: state.path, revision: state.base.revision, text: state.draft };
  return structuredClone(state.pending);
}
export function commit(hub, request) {
  if (hub.operations[request.id]) return hub.operations[request.id];
  const current = hub.files[request.path];
  const outcome = !current || current.revision !== request.revision
    ? { kind: 'conflict' }
    : { kind: 'accepted', revision: current.revision + 1, text: request.text };
  if (outcome.kind === 'accepted') hub.files[request.path] = { revision: outcome.revision, text: outcome.text };
  hub.operations[request.id] = outcome;
  return outcome;
}
export function acknowledge(state, id, outcome) {
  if (state.pending?.id !== id) return;
  if (outcome.kind === 'accepted') {
    state.base = { revision: outcome.revision, text: outcome.text };
    state.pause = '';
  } else state.pause = outcome.kind;
  state.pending = null;
}
export function observe(state, accepted) {
  if (state.pending) return;
  if (!accepted || accepted.revision !== state.base.revision) {
    if (dirty(state)) state.pause = 'conflict';
    else if (accepted) { state.base = structuredClone(accepted); state.draft = accepted.text; state.pause = ''; }
    else state.pause = 'deleted';
  }
}
export function reconcile(state, hub) {
  const request = state.pending;
  if (request) {
    const outcome = hub.operations[request.id];
    if (!outcome) { state.pause = 'uncertain'; return; }
    acknowledge(state, request.id, outcome);
  }
  observe(state, hub.files[state.path]);
  if (!state.pause && dirty(state)) state.pause = 'review';
}
