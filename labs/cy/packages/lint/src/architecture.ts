import { execFileSync } from 'node:child_process';
import { globSync, readFileSync, realpathSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, matchesGlob, relative, resolve } from 'node:path';

import { packageTests } from 'cy/test-config';
import { Schema } from 'effect';
import { configDefaults } from 'vite-plus/test/config';
// Oxc parser and resolver as shipped inside the Vite+ core (the `vite` alias); no extra dependency.
import { ResolverFactory } from 'vite/rolldown/experimental';
import { parseSync, Visitor } from 'vite/rolldown/utils';

const readProjects = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ path: Schema.NonEmptyString }))),
);
const dependencyGroup = Schema.optionalKey(Schema.Record(Schema.String, Schema.String));
const readManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.NonEmptyString,
      private: Schema.Literal(true),
      dependencies: dependencyGroup,
      devDependencies: dependencyGroup,
      optionalDependencies: dependencyGroup,
      peerDependencies: dependencyGroup,
      scripts: Schema.optionalKey(Schema.Struct({ test: Schema.optionalKey(Schema.NonEmptyString) })),
      exports: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    }),
  ),
);

// The dependency gate (README "Automated dependency gates"): every import in a workspace's `src`
// that reaches another workspace must use its package name and an exported entry, never an
// application, and a `/server` entry only from the API. Inside a workspace, no other entry may
// reach its `/server` entry. No computed imports, no cycle between workspaces,
// type-only edges included.
export function checkArchitecture(root: string) {
  const resolver = new ResolverFactory({
    // Resolve Cy aliases before rejecting non-canonical imports.
    tsconfig: { configFile: resolve(root, 'labs/cy/tsconfig.json') },
    conditionNames: ['import', 'default'],
    extensions: ['.ts', '.js', '.mjs'],
  });
  const projects = execFileSync('pnpm', ['-r', 'list', '--depth', '-1', '--json'], { cwd: root, encoding: 'utf8' });
  const rootDir = realpathSync(root);
  const labs = resolve(rootDir, 'labs');
  const cy = resolve(labs, 'cy');
  const workspaces = readProjects(projects)
    .map(({ path }) => realpathSync(path))
    .filter(dir => dir === cy || dir.startsWith(`${cy}/`))
    // The closest package owns a file, even when the lab itself has a manifest.
    .sort((a, b) => b.length - a.length)
    .map(dir => {
      const manifest = readManifest(readFileSync(resolve(dir, 'package.json'), 'utf8'));
      const { name, exports = {}, scripts } = manifest;
      // The private Cy names are not ours on npm. Never allow registry fallback.
      for (const group of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const) {
        for (const [dependency, version] of Object.entries(manifest[group] ?? {})) {
          if ((dependency === 'cy' || dependency.startsWith('@cy/')) && version !== 'workspace:*') {
            throw new Error(`${name}: ${dependency} must use workspace:*`);
          }
        }
      }
      return { name, exports, scripts, dir };
    });
  if (!workspaces.length) {
    throw new Error('no workspaces found');
  }
  const ownerOf = (file: string) => workspaces.find(candidate => file.startsWith(`${candidate.dir}/`));
  // Compare Vitest's conventional filenames with the narrower selection used by our tasks.
  for (const file of globSync(configDefaults.include, {
    cwd: rootDir,
    exclude: [...configDefaults.exclude, '**/dist/**', 'labs/!(cy)/**'],
  })) {
    const absolute = resolve(rootDir, file);
    const owner = ownerOf(absolute);
    if (!owner || owner.dir === cy) {
      throw new Error(`${file}: undiscovered test; put tests in the package they exercise`);
    }
    const local = relative(owner.dir, absolute);
    if (!packageTests.include.some(pattern => matchesGlob(local, pattern))) {
      throw new Error(`${file}: undiscovered test; expected ${packageTests.include.join(', ')}`);
    }
    if (!owner.scripts?.test) {
      throw new Error(`${file}: ${owner.name} needs a test script`);
    }
  }
  const graph = new Map<string, Set<string>>();
  let files = 0;
  for (const workspace of workspaces) {
    const dependencies = new Set<string>();
    graph.set(workspace.name, dependencies);
    const local = new Map<string, Array<string>>();
    for (const path of globSync('src/**/*', { cwd: workspace.dir, withFileTypes: true })) {
      if (!path.isFile()) {
        continue;
      }
      const file = resolve(path.parentPath, path.name);
      const fail = (reason: string): never => {
        throw new Error(`${relative(root, file)}: ${reason}`);
      };
      // The web slice adds Svelte parsing; until then a silently skipped file would be a hole.
      if (!/\.(ts|js|mjs)$/.test(file)) {
        fail('the dependency gate cannot check this file type');
      }
      const result = parseSync(file, readFileSync(file, 'utf8'));
      const [error] = result.errors;
      if (error) {
        fail(`parse error: ${error.message}`);
      }
      files++;
      function edge(specifier: unknown) {
        if (typeof specifier !== 'string') {
          return fail('computed import');
        }
        if (isBuiltin(specifier)) {
          return;
        }
        const target = resolver.sync(dirname(file), specifier).path;
        if (!target) {
          return fail(`unresolved import: ${specifier}`);
        }
        const real = realpathSync(target);
        if (real.startsWith(`${labs}/`) && !real.startsWith(`${cy}/`)) {
          fail('cross-lab import');
        }
        const destination = ownerOf(real);
        if (real.startsWith(`${destination?.dir ?? cy}/test/`) || real.startsWith(`${rootDir}/test/`)) {
          fail(`production import from test directory: ${specifier}`);
        }
        if (destination === workspace) {
          local.set(file, [...(local.get(file) ?? []), real]);
        }
        if (!destination || destination === workspace) {
          return;
        }
        if (specifier !== destination.name && !specifier.startsWith(`${destination.name}/`)) {
          fail('non-canonical workspace import');
        }
        if (destination.name === '@cy/testing') {
          fail('test helper imported at runtime');
        }
        if (destination.name === '@cy/db') {
          fail('migration tooling imported at runtime');
        }
        if (destination.dir.includes('/apps/')) {
          fail('application source import');
        }
        const entry = specifier === destination.name ? '.' : `./${specifier.slice(destination.name.length + 1)}`;
        if (!Object.hasOwn(destination.exports, entry)) {
          fail('private entry of another workspace');
        }
        // shortcut: only the API composes server entries today; when the first Module arrives,
        // also allow a `/server` entry to import another one from a file only server entries reach.
        if (entry === './server' && workspace.name !== '@cy/api') {
          fail('server entry imported outside the API');
        }
        dependencies.add(destination.name);
      }
      new Visitor({
        ImportDeclaration: node => edge(node.source.value),
        ExportAllDeclaration: node => edge(node.source.value),
        ExportNamedDeclaration(node) {
          if (node.source) {
            edge(node.source.value);
          }
        },
        ImportExpression: node => edge(node.source.type === 'Literal' ? node.source.value : undefined),
        TSImportType: node => edge(node.source.value),
      }).visit(result.program);
    }
    // A root barrel that re-exports the server entry would hand it to every caller.
    const { './server': server, ...portable } = workspace.exports;
    if (!server) {
      continue;
    }
    const serverFile = resolve(workspace.dir, server);
    for (const [entry, target] of Object.entries(portable)) {
      const seen = new Set<string>();
      (function reach(file: string) {
        if (file === serverFile) {
          throw new Error(`${workspace.name}: server entry reachable from its "${entry}" entry`);
        }
        if (seen.has(file)) {
          return;
        }
        seen.add(file);
        local.get(file)?.forEach(reach);
      })(resolve(workspace.dir, target));
    }
  }
  if (!files) {
    throw new Error('no source files found');
  }
  const done = new Set<string>();
  (function walk(names: Iterable<string>, path: Array<string>) {
    for (const name of names) {
      if (path.includes(name)) {
        throw new Error(`workspace cycle: ${[...path, name].join(' -> ')}`);
      }
      if (done.has(name)) {
        continue;
      }
      const dependencies = graph.get(name);
      if (!dependencies) {
        throw new Error(`unknown workspace: ${name}`);
      }
      walk(dependencies, [...path, name]);
      done.add(name);
    }
  })(graph.keys(), []);
  return { files, workspaces: workspaces.length };
}

if (import.meta.main) {
  const { files, workspaces } = checkArchitecture(resolve(process.argv[2] ?? '.'));
  process.stdout.write(`Cy dependency gate: ${files} files in ${workspaces} workspaces follow the import rules.\n`);
  // Stays until the web slice adds these fixtures (README "Automated dependency gates").
  process.stdout.write(
    'INCOMPLETE: there is no web app yet, so Svelte script imports, slice-to-slice imports, a web ' +
      'Store import and the browser bundle are not checked.\n',
  );
}
