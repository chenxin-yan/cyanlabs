import { globSync, readFileSync, realpathSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
// Oxc parser and resolver as shipped inside the Vite+ core (the `vite` alias); no extra dependency.
import { ResolverFactory } from 'vite/rolldown/experimental';
import { parseSync } from 'vite/rolldown/utils';

// The dependency gate (README "Automated dependency gates"): every import in a workspace's `src`
// that reaches another workspace must use its package name and an exported entry, never an
// application, and a `/server` entry only from the API. Inside a workspace, no other entry may
// reach its `/server` entry. No computed imports, no CommonJS, no cycle between workspaces,
// type-only edges included.
export function checkArchitecture(root: string) {
  const resolver = new ResolverFactory({
    // Explicit root tsconfig, so `paths` aliases resolve and are then rejected as non-canonical.
    tsconfig: { configFile: resolve(root, 'tsconfig.json') },
    conditionNames: ['import', 'default'],
    extensions: ['.ts', '.js', '.mjs'],
  });
  const workspaces = globSync(['apps/*/package.json', 'packages/*/package.json'], { cwd: root }).map(file => ({
    name: '',
    exports: {},
    ...JSON.parse(readFileSync(resolve(root, file), 'utf8')),
    dir: realpathSync(dirname(resolve(root, file))),
  }));
  if (!workspaces.length) throw new Error('no workspaces found');
  const graph = new Map<string, Set<string>>(workspaces.map(workspace => [workspace.name, new Set()]));
  let files = 0;
  for (const workspace of workspaces) {
    const local = new Map<string, string[]>();
    for (const path of globSync('src/**/*', { cwd: workspace.dir, withFileTypes: true })) {
      if (!path.isFile()) continue;
      const file = resolve(path.parentPath, path.name);
      const fail = (reason: string): never => {
        throw new Error(`${relative(root, file)}: ${reason}`);
      };
      // The web slice adds Svelte parsing; until then a silently skipped file would be a hole.
      if (!/\.(ts|js|mjs)$/.test(file)) fail('the dependency gate cannot check this file type');
      const result = parseSync(file, readFileSync(file, 'utf8'));
      if (result.errors.length) fail(`parse error: ${result.errors[0]!.message}`);
      files++;
      function edge(specifier: unknown) {
        if (typeof specifier !== 'string') return fail('computed import');
        if (isBuiltin(specifier)) return;
        const target = resolver.sync(dirname(file), specifier).path;
        if (!target) return fail(`unresolved import: ${specifier}`);
        const real = realpathSync(target);
        const destination = workspaces.find(candidate => real.startsWith(`${candidate.dir}/`));
        if (destination === workspace) local.set(file, [...(local.get(file) ?? []), real]);
        if (!destination || destination === workspace) return;
        if (specifier !== destination.name && !specifier.startsWith(`${destination.name}/`))
          fail('non-canonical workspace import');
        if (destination.name === '@cyanlabs/db') fail('migration tooling imported at runtime');
        if (destination.dir.includes('/apps/')) fail('application source import');
        const entry = specifier === destination.name ? '.' : `./${specifier.slice(destination.name.length + 1)}`;
        if (!Object.hasOwn(destination.exports, entry)) fail('private entry of another workspace');
        // shortcut: only the API composes server entries today; when the first Module arrives,
        // also allow a `/server` entry to import another one from a file only server entries reach.
        if (entry === './server' && workspace.name !== '@cyanlabs/api') fail('server entry imported outside the API');
        graph.get(workspace.name)!.add(destination.name);
      }
      // The parser's node types are not exported through the `vite` alias, so nodes are untyped.
      (function visit(node: any) {
        if (!node || typeof node !== 'object') return;
        if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && node.source)
          edge(node.source.value);
        if (node.type === 'ImportExpression') edge(node.source?.value);
        if (node.type === 'TSImportType') edge(node.source?.value ?? node.argument?.literal?.value);
        if (node.type === 'TSImportEqualsDeclaration') fail('CommonJS import');
        if (node.type === 'CallExpression' && node.callee?.name === 'require') fail('CommonJS escape');
        // Any mention: a named import, or a member of the `node:module` namespace.
        if (node.type === 'Identifier' && node.name === 'createRequire') fail('CommonJS escape');
        for (const child of Object.values(node)) visit(child);
      })(result.program);
    }
    // A root barrel that re-exports the server entry would hand it to every caller.
    const { './server': server, ...portable } = workspace.exports as Record<string, string>;
    for (const [entry, target] of server ? Object.entries(portable) : []) {
      const seen = new Set<string>();
      (function reach(file: string) {
        if (file === resolve(workspace.dir, server!))
          throw new Error(`${workspace.name}: server entry reachable from its "${entry}" entry`);
        if (seen.has(file)) return;
        seen.add(file);
        local.get(file)?.forEach(reach);
      })(resolve(workspace.dir, target));
    }
  }
  if (!files) throw new Error('no source files found');
  const done = new Set<string>();
  (function walk(names: Iterable<string>, path: string[]) {
    for (const name of names) {
      if (path.includes(name)) throw new Error(`workspace cycle: ${[...path, name].join(' -> ')}`);
      if (done.has(name)) continue;
      walk(graph.get(name)!, [...path, name]);
      done.add(name);
    }
  })(graph.keys(), []);
  return { files, workspaces: workspaces.length };
}

if (import.meta.main) {
  const { files, workspaces } = checkArchitecture(resolve(process.argv[2] ?? '.'));
  console.log(`dependency gate: ${files} files in ${workspaces} workspaces follow the import rules.`);
  // Stays until the web slice adds these fixtures (README "Automated dependency gates").
  console.log(
    'INCOMPLETE: there is no web app yet, so Svelte script imports, slice-to-slice imports, a web ' +
      'Store import and the browser bundle are not checked.',
  );
}
