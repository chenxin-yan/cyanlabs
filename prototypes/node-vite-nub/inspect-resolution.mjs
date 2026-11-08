import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

// `vite` is the Vite+ core alias, so its provider is @voidzero-dev/vite-plus-core.
const tracked = ['effect', 'vitest', 'vite'];
const workspaces = ['.', ...['apps', 'packages'].flatMap(dir => readdirSync(dir).map(name => `${dir}/${name}`))];

// Physical: every installed package and workspace that declares a tracked name,
// mapped to the real directory its sibling link points at. No module is imported.
const physical = Object.fromEntries(tracked.map(name => [name, new Map()]));
function record(consumer, pkg, modules) {
  for (const name of tracked) {
    if (!pkg.dependencies?.[name] && !pkg.devDependencies?.[name] && !pkg.peerDependencies?.[name]) continue;
    const link = resolve(modules, name);
    if (!existsSync(link)) continue; // unresolved optional peer
    const provider = realpathSync(link);
    const consumers = physical[name].get(provider) ?? new Set();
    consumers.add(consumer);
    physical[name].set(provider, consumers);
  }
}
for (const dir of workspaces) {
  const pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'));
  record(`workspace:${dir}`, pkg, resolve(dir, 'node_modules'));
}
for (const entry of readdirSync('node_modules/.pnpm')) {
  const modules = resolve('node_modules/.pnpm', entry, 'node_modules');
  let names;
  try {
    names = readdirSync(modules);
  } catch {
    continue;
  }
  for (const name of names.flatMap(n =>
    n.startsWith('@') ? readdirSync(resolve(modules, n)).map(c => `${n}/${c}`) : [n],
  )) {
    const dir = resolve(modules, name);
    if (realpathSync(dir) !== dir) continue; // sibling link, not this entry's own package
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    record(`${pkg.name}@${pkg.version}`, pkg, modules);
  }
}

// Runtime: import each workspace's identity-relevant entries in one Node process
// per workspace (bare specifiers resolve from cwd) and record every loaded copy.
const runtimeEntries = {
  '.': ['effect', '@effect/vitest', 'vitest', 'vite-plus/test', 'vite'],
  // apps/api and apps/cli also load the source-exported workspace client and their test entries.
  'apps/api': [
    'effect',
    '@effect/platform-node',
    '@effect/sql-pg',
    'drizzle-orm/effect-postgres',
    '@probe/api-client',
    '@effect/vitest',
    'vitest',
    'vite-plus/test',
  ],
  'apps/cli': ['effect', '@crustjs/effect', '@probe/api-client', 'vite-plus/test'],
  // vite-plus, Kit's plugin and the Svelte plugin must share one core in a web process,
  // and the shared client must load the same Effect as the app.
  'apps/web': [
    'effect',
    '@probe/api-client',
    'vite',
    'vite-plus',
    '@sveltejs/kit/vite',
    '@sveltejs/vite-plugin-svelte',
  ],
};
const child = `
import { registerHooks } from 'node:module';
const seen = new Set();
const pattern = /node_modules\\/\\.pnpm\\/([^/]+)\\/node_modules\\/(effect|vitest|@voidzero-dev\\/vite-plus-core)\\//;
registerHooks({ resolve(specifier, context, next) {
  const result = next(specifier, context);
  const match = result.url.match(pattern);
  if (match) seen.add(match[2] + ' ' + match[1]);
  return result;
} });
const loaded = {};
for (const specifier of JSON.parse(process.env.ENTRIES)) loaded[specifier] = await import(specifier);
const same = (a, b) => a && b ? a.expect === b.expect : null;
console.log(JSON.stringify({ copies: [...seen].sort(),
  expectIdentity: { effectVitestVsVitePlusTest: same(loaded['@effect/vitest'], loaded['vite-plus/test']),
    vitePlusTestVsVitest: same(loaded['vite-plus/test'], loaded.vitest) } }));
`;
const runtime = {};
for (const [cwd, entries] of Object.entries(runtimeEntries)) {
  runtime[cwd] = JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', child], {
      cwd,
      env: { ...process.env, ENTRIES: JSON.stringify(entries) },
      encoding: 'utf8',
    }),
  );
}

let failed = false;
for (const [name, providers] of Object.entries(physical)) {
  console.log(
    JSON.stringify(
      {
        name,
        physicalCopies: providers.size,
        providers: [...providers].map(([path, consumers]) => ({ path, consumers: [...consumers].sort() })),
      },
      null,
      2,
    ),
  );
  // Effect is shared by every workspace an API/CLI process loads, so it needs one
  // copy on disk. The Vite+ core and Vitest split by TypeScript peer context while
  // apps/web keeps the TS6 Svelte companion (owner-approved); the runtime checks
  // below require exactly one copy of each per process instead.
  if (name === 'effect' && providers.size !== 1) failed = true;
}
const runtimeEffect = new Set();
for (const [cwd, result] of Object.entries(runtime)) {
  console.log(JSON.stringify({ runtime: cwd, entries: runtimeEntries[cwd], ...result }, null, 2));
  for (const pkg of ['effect', 'vitest', '@voidzero-dev/vite-plus-core']) {
    const copies = result.copies.filter(c => c.startsWith(`${pkg} `));
    if (copies.length > 1) failed = true;
    if (pkg === 'effect') copies.forEach(c => runtimeEffect.add(c));
  }
  if (Object.values(result.expectIdentity).includes(false)) failed = true;
}
console.log(JSON.stringify({ effectCopiesAcrossRuntimes: [...runtimeEffect] }));
if (runtimeEffect.size !== 1) failed = true;
if (failed) process.exitCode = 1;
