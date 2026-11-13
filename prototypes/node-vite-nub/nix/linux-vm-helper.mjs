// Issue #35 probe, VM test fixture only: test-side actions on the Sync prototype, imported from the
// packaged copy (<os>/lib/os/sync-prototype). Usage: node linux-vm-helper.mjs <prototype dir> <action> [args]
//   enroll <root>        TEST-ONLY enrollment, as sync-cases.mjs enroll() (real enrollment is an open ADR-0004 condition)
//   hub-init <hub dir>   the prototype hub schema plus its seed revision (as sync-cases.mjs fresh())
//   hub-remote <hub dir> another replica's accepted revision on top of the hub head
//   hub-counts           revisions|receipts|conflicts
// Needs SYNC_PROTOTYPE_CONTAINER_CLI=podman and the scratch hub container for the hub actions.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const [dir, action, target] = process.argv.slice(2);
const load = name => import(pathToFileURL(path.join(dir, name)).href);
const { identity, save } = await load('lifecycle.mjs');
const { hash, json, request, sql, submit } = await load('hub-commit.mjs');

if (action === 'enroll') {
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'note.md'), 'base');
  save(target, 'baseline.json', { root: identity(target), revision: 1, hash: hash('seed') });
  save(target, 'outbox.json', { root: identity(target), entries: [] });
} else if (action === 'hub-init') {
  sql(fs.readFileSync(path.join(dir, 'hub-commit.sql'), 'utf8'));
  fs.mkdirSync(path.join(target, 'atlas'), { recursive: true });
  fs.mkdirSync(path.join(target, 'objects'));
  console.log(JSON.stringify(submit(target, request('seed', 0, 'seed'))));
} else if (action === 'hub-remote') {
  const head = json('SELECT row_to_json(h) FROM head h;');
  console.log(JSON.stringify(submit(target, request('remote', head.revision, 'hub!'))));
} else if (action === 'hub-counts') {
  console.log(
    sql('SELECT (SELECT count(*) FROM revisions), (SELECT count(*) FROM receipts), (SELECT count(*) FROM conflicts);'),
  );
} else {
  throw new Error(`unknown action ${action}`);
}
