import { globSync, readFileSync, realpathSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { parse } from 'svelte/compiler';
// Oxc parser and resolver as shipped inside the Vite+ core (the `vite` alias); no extra dependency.
import { ResolverFactory } from 'vite/rolldown/experimental';
import { parseSync } from 'vite/rolldown/utils';

// Workspace import rules: canonical, exported entries only; no migration tooling, application
// source or server implementation imports; no CommonJS escapes; no cycles, type-only included.
export function checkArchitecture(root) {
  const resolver = new ResolverFactory({
    // Explicit root tsconfig: with 'auto' the root `paths` shortcuts were not applied.
    tsconfig: { configFile: resolve(root, 'tsconfig.json') },
    conditionNames: ['import', 'default'],
    extensions: ['.ts', '.js', '.mjs', '.svelte'],
  });
  const workspaces = globSync(['apps/*/package.json', 'packages/*/package.json'], { cwd: root }).map(file => ({
    ...JSON.parse(readFileSync(resolve(root, file), 'utf8')),
    dir: realpathSync(dirname(resolve(root, file))),
  }));
  if (!workspaces.length) throw new Error('No workspaces parsed');
  const owner = file => workspaces.find(w => file.startsWith(w.dir + '/'));
  const graph = new Map(workspaces.map(w => [w.name, new Set()]));
  let parsed = 0;
  for (const workspace of workspaces) {
    for (const path of globSync('src/**/*.{ts,js,mjs,svelte}', { cwd: workspace.dir })) {
      const file = resolve(workspace.dir, path);
      const fail = reason => {
        throw new Error(`${relative(root, file)}: ${reason}`);
      };
      const source = readFileSync(file, 'utf8');
      let ast;
      if (file.endsWith('.svelte')) {
        ast = parse(source, { modern: true });
      } else {
        const result = parseSync(file, source);
        if (result.errors.length) fail('parse error: ' + result.errors[0].message);
        ast = result.program;
      }
      parsed++;
      function edge(specifier) {
        if (typeof specifier !== 'string') fail('computed import');
        if (isBuiltin(specifier)) return;
        const { path: target } = resolver.sync(dirname(file), specifier);
        if (!target) fail('unresolved import: ' + specifier);
        const destination = owner(realpathSync(target));
        if (!destination || destination === workspace) return;
        const subpath = specifier === destination.name ? '.' : './' + specifier.slice(destination.name.length + 1);
        if (specifier !== destination.name && !specifier.startsWith(destination.name + '/'))
          fail('non-canonical workspace import');
        if (!Object.hasOwn(destination.exports ?? {}, subpath)) fail('private workspace entry');
        if (destination.name === '@probe/db') fail('runtime import of migration tooling');
        if (destination.dir.includes('/apps/')) fail('application source import');
        if (subpath === './server' && workspace.name !== '@probe/api') fail('server implementation import');
        graph.get(workspace.name).add(destination.name);
      }
      function visit(node) {
        if (!node || typeof node !== 'object') return;
        if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && node.source)
          edge(node.source.value);
        if (node.type === 'ImportExpression') edge(node.source?.value);
        if (node.type === 'TSImportType') edge(node.source?.value ?? node.argument?.literal?.value);
        if (node.type === 'TSImportEqualsDeclaration') fail('CommonJS import');
        if (node.type === 'CallExpression' && ['require', 'createRequire'].includes(node.callee?.name))
          fail('CommonJS escape');
        if (node.type === 'ImportSpecifier' && node.imported?.name === 'createRequire') fail('CommonJS escape');
        for (const child of Object.values(node)) {
          if (Array.isArray(child)) child.forEach(visit);
          else if (child && typeof child === 'object') visit(child);
        }
      }
      visit(ast);
    }
  }
  if (!parsed) throw new Error('No source files parsed');
  const complete = new Set();
  function walk(name, path = []) {
    if (path.includes(name)) throw new Error('workspace cycle: ' + [...path, name].join(' -> '));
    if (complete.has(name)) return;
    for (const next of graph.get(name)) walk(next, [...path, name]);
    complete.add(name);
  }
  for (const workspace of workspaces) walk(workspace.name);
  return { parsed, workspaces: workspaces.length };
}

if (import.meta.main) console.log(checkArchitecture(resolve(process.argv[2] ?? '.')));
