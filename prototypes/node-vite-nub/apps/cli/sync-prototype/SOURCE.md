# Vendored Sync prototype (issue #35 probe)

Copied from branch `prototype/sync-safety` at `2d628bbbdfeb7c2d9ffb5509a5203fef47450e44`,
`prototypes/sync-safety/`. `hub-commit.mjs`, `hub-commit.sql` and `retirement.mjs` are byte-identical
to that commit. `lifecycle.mjs` has one owner-approved change: a main guard plus an export line (the
same guard `hub-commit.mjs` and `retirement.mjs` already use), so `sync run` can import
`capture`/`recover` without running the harness. This is a main guard plus exports, not an export-only
change. No protocol code changed. `retained-install.ts` is not copied: it is spawned only by
`pull()`/installer faults, which `sync run` does not call.

The package copies this directory to `lib/os/sync-prototype`; `src/sync.ts` loads it at runtime
(unbundled, because the guards and the hub child process need the real file paths).

## Diff of `lifecycle.mjs` against 2d628bb

```diff
@@ -152,13 +152,16 @@
   return result;
 }
 
-if (process.argv[2] === '--worker') {
+export { capture, recover, save, identity, baseline, outbox };
+
+const main = process.argv[1] && path.resolve(process.argv[1]) === script;
+if (main && process.argv[2] === '--worker') {
   const [action, root, hub, fault, now] = process.argv.slice(3);
   assert(path.basename(path.dirname(root)).startsWith('os-sync-PROTOTYPE-lifecycle-'));
   assert(['capture', 'recover', 'pull', 'retire'].includes(action));
   console.log(action === 'capture' ? capture(root, fault) : action === 'recover' ? recover(root, hub, fault)
     : action === 'pull' ? pull(root, hub, fault) : retire(root, Number(now), fault));
-} else {
+} else if (main) {
   assert.equal(spawnSync(containerCli, ['inspect', container, '--format', '{{index .Config.Labels "os.sync-safety"}}'],
     { encoding: 'utf8' }).stdout.trim(), 'throwaway');
   const root = fs.mkdtempSync(at(os.tmpdir(), 'os-sync-PROTOTYPE-lifecycle-'));
```

## SHA-256

```
fae523c3e8e187ffb891f4dbe836c8c7794c691d8d3e506a30d553994478e3db  hub-commit.mjs
95bd8db9eca30d4776b9992910ddd7fed114009b5705dfa42127b5acbce1a3dd  hub-commit.sql
d98b72e85f395fcc4111407ede26a7a7776a0591e2f4ca7eb3c4edeefe31cb16  lifecycle.mjs
ea9cc6df3c7ffda66e37e09d8cd4262f4b5892510d74ea18c6a663c11ad41496  retirement.mjs
```
