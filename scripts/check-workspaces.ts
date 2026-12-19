import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Check both the declared name and any named target, e.g. "alias": "workspace:@cy/core@*".
function dependencyNames(name: string, version: unknown) {
  const target = typeof version === 'string' && /^(?:npm|workspace):((?:@[^/]+\/)?[^@/]+)/.exec(version)?.[1];
  return target ? [name, target] : [name];
}

// Run before installation using pnpm's workspace list and only Node built-ins.
const paths = execFileSync('pnpm', ['-r', 'list', '--depth', '-1', '--parseable'], { encoding: 'utf8' });
const projects = paths
  .trimEnd()
  .split('\n')
  .map(path => {
    const dir = relative('.', path);
    const [, lab, child] = dir.split('/');
    return { dir, lab, child };
  });
const labs = new Set(projects.map(project => project.lab));

for (const { dir, lab, child } of projects) {
  const file = join(dir, 'package.json');
  const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!isObject(manifest) || !('name' in manifest) || typeof manifest.name !== 'string') {
    throw new Error(`${file}: missing package name`);
  }
  const isPrivate = 'private' in manifest && manifest.private === true;
  const published = child && !isPrivate && manifest.name.startsWith('@cyanlabs/');
  const matches = child ? manifest.name.startsWith(`@${lab}/`) : manifest.name === lab;
  if (lab && !published && (!isPrivate || !matches)) {
    throw new Error(`${file}: expected a private package named ${child ? `@${lab}/<part>` : lab}`);
  }
  for (const [key, group] of Object.entries(manifest)) {
    if (
      !['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].includes(key) ||
      !isObject(group)
    ) {
      continue;
    }
    for (const [dependency, version] of Object.entries(group)) {
      for (const name of dependencyNames(dependency, version)) {
        const owner = name.startsWith('@') ? name.slice(1).split('/')[0] : name;
        if (!labs.has(owner)) {
          continue;
        }
        if (owner !== lab) {
          throw new Error(`${file}: cross-lab dependency on ${name}`);
        }
        if (version !== 'workspace:*') {
          throw new Error(`${file}: ${name} must use workspace:*`);
        }
      }
    }
  }
}
