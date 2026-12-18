import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, it } from 'vite-plus/test';

import { checkArchitecture } from '../../src/architecture.ts';

// A synthetic repository shaped like this one: two applications, a Module with a server entry, a
// browser-safe package and Core. Each forbidden edge is added alone, must be rejected, and is removed.
it('the dependency gate accepts the allowed edges and rejects one fixture per rule', () => {
  const root = mkdtempSync(join(tmpdir(), 'cy-architecture-'));
  const cy = join(root, 'labs/cy');
  function write(file: string, text: string, base = cy) {
    mkdirSync(dirname(join(base, file)), { recursive: true });
    writeFileSync(join(base, file), text);
  }
  try {
    write('package.json', '{"name":"root","private":true}', root);
    write(
      'pnpm-workspace.yaml',
      'packages:\n  - labs/*\n  - labs/*/apps/*\n  - labs/*/packages/*\n  - labs/cy/other/*\n',
      root,
    );
    // The lab package must not claim the tests or imports of its nested workspaces.
    write('package.json', '{"name":"cy","private":true,"scripts":{"test":"vp run -r test:task"}}');
    write('labs/other/package.json', '{"name":"other"}', root);
    write('labs/other/src/App.svelte', '<p>Other lab</p>', root);
    write('labs/other/src/index.ts', 'export const value = 1;', root);
    write('labs/other/packages/lib/package.json', '{"name":"@other/lib"}', root);
    write('labs/other/packages/lib/src/example.spec.ts', '', root);
    for (const [dir, name, exports] of [
      ['apps/api', 'api', undefined],
      ['apps/cli', 'cli', undefined],
      ['packages/core', 'core', { '.': './src/index.ts', './server': './src/server.ts' }],
      ['packages/tasks', 'tasks', { '.': './src/index.ts', './http': './src/http.ts', './server': './src/server.ts' }],
      ['packages/api-client', 'api-client', { '.': './src/index.ts' }],
      ['other/bare', 'bare', undefined],
      ['packages/testing', 'testing', { './host': './src/index.ts' }],
      ['packages/db', 'db', { '.': './src/index.ts' }],
    ] as const) {
      const scripts = name === 'api' ? { test: 'vp run test:task' } : undefined;
      write(
        `${dir}/package.json`,
        JSON.stringify({ name: `@cy/${name}`, private: true, type: 'module', exports, scripts }),
      );
      write(`${dir}/src/index.ts`, 'export type Value = number;\n');
      write(`${dir}/src/server.ts`, 'export const store = 1;\n');
      mkdirSync(join(root, 'node_modules/@cy'), { recursive: true });
      symlinkSync(join(cy, dir), join(root, 'node_modules/@cy', name), 'dir');
    }
    write(
      'tsconfig.json',
      JSON.stringify({
        compilerOptions: {
          paths: {
            'shortcut/*': ['./packages/tasks/src/*'],
            fixture: ['./apps/api/test/runtime/probe.ts'],
          },
        },
      }),
    );
    write('apps/api/src/main.ts', 'import { store } from "@cy/tasks/server"; import "@cy/core/server"; void store;');
    write('apps/cli/src/cli.ts', 'import type { Value } from "@cy/api-client"; export type Result = Value;');
    write('apps/api/test/runtime/probe.ts', 'export * from "@cy/testing/host";');
    write('apps/api/test/unit/nested/example.test.ts', '');
    write('test/runtime/probe.ts', '', root);
    const baseline = checkArchitecture(root);
    expect(baseline).toEqual({ files: 18, workspaces: 9 });

    const rejected = [
      ['cross-lab import', 'apps/api/src/bad.ts', 'import "../../../../other/src/index.ts";', /cross-lab/],
      ['local test re-export', 'apps/api/src/bad.ts', 'export * from "../test/runtime/probe.ts";', /test directory/],
      ['alias to test fixture', 'apps/api/src/bad.ts', 'void import("fixture");', /test directory/],
      ['root test import', 'apps/api/src/bad.ts', 'import "../../../../../test/runtime/probe.ts";', /test directory/],
      ['root test', '../../test/runtime/example.test.ts', '', /undiscovered test/],
      ['orphan lab test', 'test/runtime/example.test.ts', '', /undiscovered test/],
      ['misplaced test', 'apps/api/test/misplaced.test.ts', '', /undiscovered test/],
      ['test in source', 'apps/api/src/hidden.test.ts', '', /undiscovered test/],
      ['wrong suffix', 'apps/api/test/unit/hidden.spec.ts', '', /undiscovered test/],
      ['no test task', 'packages/tasks/test/runtime/hidden.test.ts', '', /test script/],
      ['test helper in production', 'apps/api/src/bad.ts', 'import "@cy/testing/host";', /test helper/],
      ['missing workspace name', 'packages/invalid/package.json', '{"private":true}', /name/],
      ['publishable workspace', 'packages/invalid/package.json', '{"name":"@cy/invalid"}', /private/],
      [
        'registry dependency',
        'packages/invalid/package.json',
        '{"name":"@cy/invalid","private":true,"dependencies":{"@cy/core":"latest"}}',
        /workspace:\*/,
      ],
      [
        'registry dev dependency',
        'packages/invalid/package.json',
        '{"name":"@cy/invalid","private":true,"devDependencies":{"cy":"^1"}}',
        /workspace:\*/,
      ],
      ['migration tooling at runtime', 'apps/api/src/bad.ts', 'import "@cy/db";', /migration tooling/],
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
        'import "@cy/api/src/main.ts";',
        /application source/,
      ],
      [
        'server entry from a browser-safe package',
        'packages/api-client/src/bad.ts',
        'import "@cy/core/server";',
        /server entry/,
      ],
      [
        'server entry through a re-export',
        'packages/api-client/src/bad.ts',
        'export * from "@cy/tasks/server";',
        /server entry/,
      ],
      [
        'server entry through a named re-export',
        'packages/api-client/src/bad.ts',
        'export { store } from "@cy/tasks/server";',
        /server entry/,
      ],
      ['server entry through a lazy import', 'apps/cli/src/bad.ts', 'void import("@cy/tasks/server");', /server entry/],
      [
        'server entry through a type import',
        'apps/cli/src/bad.ts',
        'type S = import("@cy/tasks/server").store;',
        /server entry/,
      ],
      ['entry that is not exported', 'apps/cli/src/bad.ts', 'import "@cy/api-client/src/index.ts";', /unresolved/],
      ['entry of a package without exports', 'apps/cli/src/bad.ts', 'import "@cy/bare/src/index.ts";', /private entry/],
      ['computed import', 'apps/cli/src/bad.ts', 'const name = "@cy/tasks"; void import(name);', /computed import/],
      [
        'server entry behind a portable entry of its own package',
        'packages/tasks/src/http.ts',
        'export * from "./server.ts";',
        /server entry reachable/,
      ],
      [
        'file the gate cannot parse yet',
        'apps/cli/src/Bad.svelte',
        '<script>import "@cy/tasks/server";</script>',
        /cannot check/,
      ],
    ] as const;
    for (const [rule, file, text, reason] of rejected) {
      write(file, text);
      expect(() => checkArchitecture(root), rule).toThrow(reason);
      rmSync(join(cy, file));
      expect(checkArchitecture(root), rule).toEqual(baseline);
    }

    write('packages/tasks/src/cycle.ts', 'import type { Value } from "@cy/api-client"; export type A = Value;');
    write('packages/api-client/src/cycle.ts', 'import type { Value } from "@cy/tasks"; export type B = Value;');
    expect(() => checkArchitecture(root), 'type-only cycle between workspaces').toThrow(/workspace cycle/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('lint rejects type-only cycles and CommonJS loaders but permits ESM', () => {
  const dir = mkdtempSync('test/runtime/fixture-');
  try {
    writeFileSync(join(dir, 'a.ts'), "import type { B } from './b.ts';\nexport type A = B;\n");
    writeFileSync(join(dir, 'b.ts'), "import type { A } from './a.ts';\nexport type B = A | 1;\n");
    writeFileSync(join(dir, 'require.ts'), 'require("node:fs");');
    writeFileSync(join(dir, 'alias.ts'), 'import { createRequire as load } from "node:module"; load(import.meta.url);');
    writeFileSync(join(dir, 'valid.ts'), 'import { isBuiltin } from "node:module"; isBuiltin("fs");');
    const lint = spawnSync('vp', ['lint', '--format=unix', dir], { encoding: 'utf8' });
    expect(lint.status, lint.stdout + lint.stderr).toBe(1);
    expect(lint.stdout).toContain('no-cycle');
    expect(lint.stdout).toContain('no-require-imports');
    expect(lint.stdout).toContain('no-restricted-imports');
    expect(lint.stdout).not.toContain('valid.ts:');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
