// THROWAWAY: actual Neovim saves, synthetic text files and the existing one-file lifecycle.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { container, containerCli, sql, json, hash, request, submit } from './hub-commit.mjs';

const lifecycle = fileURLToPath(new URL('./lifecycle.mjs', import.meta.url));
const read = (file) => fs.readFileSync(file, 'utf8');
const identity = (stat) => `${stat.dev}:${stat.ino}`;
const head = () => json('SELECT row_to_json(h) FROM head h;');
assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
  { encoding: 'utf8' }).stdout.trim(), 'throwaway');
const version = spawnSync('nvim', ['--version'], { encoding: 'utf8' });
assert.equal(version.status, 0, version.error?.message ?? version.stderr);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'os-sync-PROTOTYPE-lifecycle-editors-'));
const replica = path.join(root, 'replica');
const hub = path.join(root, 'hub');
const live = path.join(replica, 'note.md');
let ownsSchema = false;
function reset(remote = true) {
  if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
  sql(read(new URL('./hub-commit.sql', import.meta.url)));
  ownsSchema = true;
  for (const dir of [replica, hub]) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir); }
  fs.mkdirSync(path.join(hub, 'atlas')); fs.mkdirSync(path.join(hub, 'objects'));
  fs.mkdirSync(path.join(replica, 'backups'));
  submit(hub, request('seed', 0, 'base'));
  fs.writeFileSync(live, 'base');
  // Make the later external replacement timestamp unambiguous, rather than rely on scheduler delays.
  fs.utimesSync(live, 1600000000, 1600000000);
  const binding = identity(fs.statSync(replica, { bigint: true }));
  fs.writeFileSync(path.join(replica, 'baseline.json'), JSON.stringify({ root: binding, revision: 1, hash: hash('base') }));
  fs.writeFileSync(path.join(replica, 'outbox.json'), JSON.stringify({ root: binding, entries: [] }));
  if (remote) submit(hub, request('remote', 1, 'hub!'));
}
const entries = () => JSON.parse(read(path.join(replica, 'outbox.json'))).entries;
function runEditor(mode, commands) {
  const stateFile = path.join(root, 'editor-state.json');
  fs.rmSync(stateFile, { force: true });
  const script = `
set nomodeline noexrc noautoread noundofile nobackup writebackup fsync
set backupskip=
let &backupdir = ${JSON.stringify(path.join(replica, 'backups'))}
let &backupcopy = '${mode}'
let g:sync = ${JSON.stringify([process.execPath, lifecycle, '--worker'])}
let g:replica = ${JSON.stringify(replica)}
let g:hub = ${JSON.stringify(hub)}
function! Sync(action, ...) abort
  let result = system(g:sync + [a:action, g:replica, g:hub, '', string(a:0 ? a:1 : 0)])
  if v:shell_error
    throw result
  endif
  return trim(result)
endfunction
try
  execute 'edit ' . fnameescape(${JSON.stringify(live)})
  setlocal nofixendofline
  ${commands}
catch
  call add(v:errors, v:exception . ' at ' . v:throwpoint)
endtry
call writefile([json_encode({'buffer': getline(1), 'modified': &modified, 'errors': v:errors})], ${JSON.stringify(stateFile)})
if !empty(v:errors)
  cquit 1
endif
qa!
`;
  const scriptFile = path.join(root, 'editor.vim');
  fs.writeFileSync(scriptFile, script);
  const result = spawnSync('nvim', ['--headless', '-u', 'NONE', '-i', 'NONE', '-n', '-S', scriptFile],
    { encoding: 'utf8', timeout: 60000, env: { ...process.env, NVIM_LOG_FILE: path.join(root, 'nvim.log') } });
  const state = fs.existsSync(stateFile) ? JSON.parse(read(stateFile)) : null;
  assert.equal(result.status, 0, JSON.stringify({ state, error: result.error?.message, stdout: result.stdout, stderr: result.stderr }));
  assert.deepEqual(state.errors, []);
  assert.equal(state.modified, 0);
  return state;
}
function observeSaveMode(fd, mode, body) {
  const old = fs.fstatSync(fd, { bigint: true });
  const current = fs.statSync(live, { bigint: true });
  assert.equal(identity(old) === identity(current), mode === 'yes', 'verify actual in-place versus replacement save');
  const bytes = Buffer.alloc(4);
  assert.equal(fs.readSync(fd, bytes, 0, 4, 0), 4);
  assert.equal(bytes.toString(), mode === 'yes' ? body : 'base');
  assert.equal(Number(old.nlink), mode === 'yes' ? 1 : 0);
}
try {
  console.log(JSON.stringify({ node: process.version, platform: process.platform, kernel: os.release(),
    editor: version.stdout.split('\n')[0], postgres: sql('SELECT version();'), containerCli,
    settings: 'clean config; backupcopy=yes/no; writebackup; backupskip cleared; no final-newline repair' }));
  for (const mode of ['yes', 'no']) {
    reset();
    const fd = fs.openSync(live, 'r');
    try {
      runEditor(mode, `
call setline(1, 'edit')
write
call assert_equal('captured', Sync('capture'))
call assert_equal('pending-outcome', Sync('pull'))
call assert_equal('conflict', Sync('recover'))
`);
      observeSaveMode(fd, mode, 'edit');
      assert.equal(read(live), 'edit');
      assert.equal(entries()[0].request.expected, 1);
      assert.equal(entries()[0].outcome.kind, 'conflict');
      assert.equal(head().hash, hash('hub!'));
      assert.equal(read(path.join(hub, 'objects', hash('edit'))), 'edit');
      console.log(`PASS backupcopy=${mode}: actual save before pull becomes a frozen conflict; observed save identity matches the selected mode`);
    } finally { fs.closeSync(fd); }

    reset(false);
    const pendingFd = fs.openSync(live, 'r');
    try {
      runEditor(mode, `
call setline(1, 'edit')
write
call assert_equal('captured', Sync('capture'))
let ignored = system(g:sync + ['recover', g:replica, g:hub, 'response', '0'])
call assert_notequal(0, v:shell_error)
call assert_equal(['edit'], readfile(g:hub . '/atlas/note.md', 'b'))
call assert_equal(v:null, json_decode(join(readfile(g:replica . '/outbox.json'))).entries[0].outcome)
call setline(1, 'late')
write
call assert_equal('pending-outcome', Sync('capture'))
call assert_equal('accepted', Sync('recover'))
call assert_equal('captured', Sync('capture'))
call assert_equal('accepted', Sync('recover'))
`);
      observeSaveMode(pendingFd, mode, 'late');
      assert.deepEqual(entries().map((e) => [e.request.body, e.request.expected, e.outcome.revision]), [['edit', 1, 2], ['late', 2, 3]]);
      assert.equal(head().hash, hash('late'));
      assert.equal(read(live), 'late');
      assert.equal(sql('SELECT count(*) FROM revisions;'), '3');
      console.log(`PASS backupcopy=${mode}: two real saves across lost acknowledgement retain separate requests and one revision each`);
    } finally { fs.closeSync(pendingFd); }

    reset();
    runEditor(mode, `
call assert_equal('installed', Sync('pull'))
edit!
setlocal nofixendofline
call assert_equal('hub!', getline(1))
call setline(1, 'edit')
write
call assert_equal('captured', Sync('capture'))
call assert_equal('accepted', Sync('recover'))
call assert_equal('retired', Sync('retire', 10))
`);
    assert.equal(entries()[0].request.expected, 2);
    assert.equal(head().hash, hash('edit'));
    assert(!fs.existsSync(path.join(replica, 'held')));
    assert.equal(read(live), 'edit');
    assert.equal(identity(fs.statSync(live)) === identity(fs.statSync(path.join(replica, 'incoming'))), mode === 'yes');
    console.log(`PASS backupcopy=${mode}: editor stays open through pull, explicit reload, new save, upload and original retirement`);

    reset();
    runEditor(mode, `
call setline(1, 'edit')
autocmd BufWritePre <buffer> ++once call assert_equal('installed', Sync('pull'))
write!
call assert_equal('captured', Sync('capture'))
call assert_equal('accepted', Sync('recover'))
`);
    assert.equal(entries()[0].request.expected, 2);
    assert.equal(head().hash, hash('edit'));
    assert.equal(read(live), 'edit');
    assert.equal(read(path.join(replica, 'held')), 'base');
    assert.equal(read(path.join(hub, 'objects', hash('hub!'))), 'hub!');
    assert.equal(identity(fs.statSync(live)) === identity(fs.statSync(path.join(replica, 'incoming'))), mode === 'yes');
    console.log(`LIMIT backupcopy=${mode}: forced stale-buffer save across BufWritePre pull overwrites delivered working bytes; accepted hub! remains in history, but Sync cannot infer buffer ancestry`);
  }
  console.log('PASS bounded headless Neovim save evidence only; forced hooks/settings, no GUI/default-profile, frequency, multi-file or power-loss claim');
} finally {
  if (ownsSchema) sql('DROP SCHEMA probe CASCADE;');
  fs.rmSync(root, { recursive: true, force: true });
}
