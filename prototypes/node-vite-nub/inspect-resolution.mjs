import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Inspect without importing application/infrastructure modules or executing hooks.
const providers = { effect: new Map(), vitest: new Map() };
for (const entry of readdirSync('node_modules/.pnpm')) {
  const modules = resolve('node_modules/.pnpm', entry, 'node_modules');
  let names;
  try { names = readdirSync(modules); } catch { continue; }
  const manifests = names.flatMap(name => name.startsWith('@')
    ? readdirSync(resolve(modules, name)).map(child => resolve(modules, name, child, 'package.json'))
    : [resolve(modules, name, 'package.json')]);
  for (const manifest of manifests) {
    let pkg;
    try { pkg = JSON.parse(readFileSync(manifest, 'utf8')); } catch { continue; }
    for (const name of Object.keys(providers)) {
      if (!pkg.dependencies?.[name] && !pkg.peerDependencies?.[name]) continue;
      const from = realpathSync(manifest);
      const provider = realpathSync(createRequire(from).resolve(name));
      const consumers = providers[name].get(provider) ?? new Set();
      consumers.add(`${pkg.name}@${pkg.version}`);
      providers[name].set(provider, consumers);
    }
  }
}
let failed = false;
for (const [name, paths] of Object.entries(providers)) {
  console.log(JSON.stringify({ name, physicalCopies: paths.size,
    providers: [...paths].map(([path, consumers]) => ({ path, consumers: [...consumers].sort() })) }, null, 2));
  if (paths.size !== 1) failed = true;
}
if (failed) process.exitCode = 1;
