import { expect, it } from 'vite-plus/test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { checkArchitecture } from './architecture.ts';

// A synthetic repository shaped like this one: two applications, a Module with a server entry, a
// browser-safe package and Core. Each forbidden edge is added alone, must be rejected, and is removed.
it('the dependency gate accepts the allowed edges and rejects one fixture per rule', () => {
  const root = mkdtempSync(join(tmpdir(), 'cy-architecture-'));
  function write(file: string, text: string) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  try {
    for (const [dir, name, exports] of [
      ['apps/api', 'api', undefined],
      ['apps/cli', 'cli', undefined],
      ['packages/core', 'core', { '.': './src/index.ts', './server': './src/server.ts' }],
      ['packages/tasks', 'tasks', { '.': './src/index.ts', './http': './src/http.ts', './server': './src/server.ts' }],
      ['packages/api-client', 'api-client', { '.': './src/index.ts' }],
      ['packages/bare', 'bare', undefined],
      ['packages/db', 'db', { '.': './src/index.ts' }],
    ] as const) {
      write(`${dir}/package.json`, JSON.stringify({ name: `@cyanlabs/${name}`, type: 'module', exports }));
      write(`${dir}/src/index.ts`, 'export type Value = number;\n');
      write(`${dir}/src/server.ts`, 'export const store = 1;\n');
      mkdirSync(join(root, 'node_modules/@cyanlabs'), { recursive: true });
      symlinkSync(join(root, dir), join(root, 'node_modules/@cyanlabs', name), 'dir');
    }
    write(
      'tsconfig.json',
      JSON.stringify({ compilerOptions: { paths: { 'shortcut/*': ['./packages/tasks/src/*'] } } }),
    );
    write(
      'apps/api/src/main.ts',
      'import { store } from "@cyanlabs/tasks/server"; import "@cyanlabs/core/server"; void store;',
    );
    write('apps/cli/src/cli.ts', 'import type { Value } from "@cyanlabs/api-client"; export type Result = Value;');
    const baseline = checkArchitecture(root);
    expect(baseline).toEqual({ files: 16, workspaces: 7 });

    const rejected = [
      ['migration tooling at runtime', 'apps/api/src/bad.ts', 'import "@cyanlabs/db";', /migration tooling/],
      [
        'cross-package relative import',
        'apps/cli/src/bad.ts',
        'import "../../../packages/tasks/src/index.ts";',
        /non-canonical/,
      ],
      ["alias into another workspace's source", 'apps/cli/src/bad.ts', 'import "shortcut/index";', /non-canonical/],
      [
        'application importing an application',
        'apps/cli/src/bad.ts',
        'import "@cyanlabs/api/src/main.ts";',
        /application source/,
      ],
      [
        'server entry from a browser-safe package',
        'packages/api-client/src/bad.ts',
        'import "@cyanlabs/core/server";',
        /server entry/,
      ],
      [
        'server entry through a re-export',
        'packages/api-client/src/bad.ts',
        'export * from "@cyanlabs/tasks/server";',
        /server entry/,
      ],
      [
        'server entry through a lazy import',
        'apps/cli/src/bad.ts',
        'void import("@cyanlabs/tasks/server");',
        /server entry/,
      ],
      [
        'server entry through a type import',
        'apps/cli/src/bad.ts',
        'type S = import("@cyanlabs/tasks/server").store;',
        /server entry/,
      ],
      [
        'entry that is not exported',
        'apps/cli/src/bad.ts',
        'import "@cyanlabs/api-client/src/index.ts";',
        /unresolved/,
      ],
      [
        'entry of a package without exports',
        'apps/cli/src/bad.ts',
        'import "@cyanlabs/bare/src/index.ts";',
        /private entry/,
      ],
      [
        'computed import',
        'apps/cli/src/bad.ts',
        'const name = "@cyanlabs/tasks"; void import(name);',
        /computed import/,
      ],
      ['CommonJS require', 'apps/cli/src/bad.ts', 'const tasks = require("@cyanlabs/tasks");', /CommonJS/],
      ['CommonJS createRequire', 'apps/cli/src/bad.ts', 'import { createRequire } from "node:module";', /CommonJS/],
      [
        'CommonJS createRequire through a namespace',
        'apps/cli/src/bad.ts',
        'import * as m from "node:module"; m.createRequire(import.meta.url);',
        /CommonJS/,
      ],
      [
        'server entry behind a portable entry of its own package',
        'packages/tasks/src/http.ts',
        'export * from "./server.ts";',
        /server entry reachable/,
      ],
      [
        'file the gate cannot parse yet',
        'apps/cli/src/Bad.svelte',
        '<script>import "@cyanlabs/tasks/server";</script>',
        /cannot check/,
      ],
    ] as const;
    for (const [rule, file, text, reason] of rejected) {
      write(file, text);
      expect(() => checkArchitecture(root), rule).toThrow(reason);
      rmSync(join(root, file));
      expect(checkArchitecture(root), rule).toEqual(baseline);
    }

    write('packages/tasks/src/cycle.ts', 'import type { Value } from "@cyanlabs/api-client"; export type A = Value;');
    write('packages/api-client/src/cycle.ts', 'import type { Value } from "@cyanlabs/tasks"; export type B = Value;');
    expect(() => checkArchitecture(root), 'type-only cycle between workspaces').toThrow(/workspace cycle/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('lint rejects a type-only cycle between files of one workspace', () => {
  const dir = mkdtempSync(resolve('tooling/.lint-fixture-'));
  try {
    writeFileSync(join(dir, 'a.ts'), "import type { B } from './b.ts';\nexport type A = B;\n");
    writeFileSync(join(dir, 'b.ts'), "import type { A } from './a.ts';\nexport type B = A | 1;\n");
    const lint = spawnSync(resolve('node_modules/.bin/vp'), ['lint', dir], { encoding: 'utf8' });
    expect(lint.status, lint.stdout + lint.stderr).not.toBe(0);
    expect(lint.stdout + lint.stderr).toMatch(/no-cycle/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// README "Versions and runtime": two installed copies would be two runtimes with separate services.
it('exactly one copy of Effect is installed', () => {
  expect(readdirSync('node_modules/.pnpm').filter(name => name.startsWith('effect@'))).toHaveLength(1);
});
