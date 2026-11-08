import { expect, it } from 'vite-plus/test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkArchitecture } from './architecture.mjs';

it('architecture gate parses and rejects each prohibited edge, including Svelte and types', () => {
  const root = mkdtempSync(join(tmpdir(), 'os-architecture-'));
  function write(file: string, text: string) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  try {
    for (const [dir, name] of [
      ['apps/web', 'web'],
      ['packages/tasks', 'tasks'],
      ['packages/notes', 'notes'],
      ['packages/api-client', 'api-client'],
    ]) {
      write(
        dir + '/package.json',
        JSON.stringify({
          name: '@probe/' + name,
          type: 'module',
          exports: { '.': './src/index.ts', './server': './src/server.ts' },
        }),
      );
      write(dir + '/src/index.ts', 'export type Value = number;\n');
      write(dir + '/src/server.ts', 'export const store = 1;\n');
      mkdirSync(join(root, 'node_modules/@probe'), { recursive: true });
      symlinkSync(join(root, dir), join(root, 'node_modules/@probe', name), 'dir');
    }
    write(
      'tsconfig.json',
      JSON.stringify({
        compilerOptions: { paths: { 'shortcut/*': ['./packages/tasks/src/*'], 'local/*': ['./apps/web/src/*'] } },
      }),
    );
    write(
      'apps/web/src/allowed.ts',
      'import type { Value } from "@probe/api-client"; import type { Value as Local } from "local/index"; export type Result = Value | Local;',
    );
    const baseline = checkArchitecture(root);
    expect(baseline.parsed).toBe(9);
    const cases = [
      ['apps/web/src/bad.ts', 'import { store } from "@probe/tasks/server";', /server implementation/],
      ['packages/notes/src/bad.ts', 'export { store } from "@probe/tasks/server";', /server implementation/],
      ['apps/web/src/bad.ts', 'import { store } from "../../../packages/tasks/src/server.ts";', /non-canonical/],
      ['apps/web/src/bad.ts', 'import { store } from "shortcut/server";', /non-canonical/],
      [
        'apps/web/src/Bad.svelte',
        '<script lang="ts">import { store } from "@probe/tasks/server";</script><p>{store}</p>',
        /server implementation/,
      ],
      [
        'apps/web/src/Bad.svelte',
        '<script module lang="ts">export { store } from "@probe/tasks/server";</script>',
        /server implementation/,
      ],
      ['apps/web/src/bad.ts', 'void import("@probe/tasks/server");', /server implementation/],
      ['apps/web/src/bad.ts', 'const target = "@probe/tasks/server"; void import(target);', /computed import/],
      ['apps/web/src/bad.ts', 'const store = require("@probe/tasks/server");', /CommonJS/],
      ['apps/web/src/bad.ts', 'type Store = import("@probe/tasks/server").store;', /server implementation/],
      ['apps/web/src/Bad.svelte', '<script lang="ts">const = broken;</script>', /./],
    ] as const;
    for (const [file, text, reason] of cases) {
      write(file, text);
      expect(() => checkArchitecture(root), file).toThrow(reason);
      rmSync(join(root, file));
      expect(checkArchitecture(root)).toEqual(baseline);
    }
    write('packages/tasks/src/cycle.ts', 'import type { Value } from "@probe/notes"; export type A = Value;');
    write('packages/notes/src/cycle.ts', 'import type { Value } from "@probe/tasks"; export type B = Value;');
    expect(() => checkArchitecture(root)).toThrow(/workspace cycle/);
    console.log(JSON.stringify({ allowedFilesParsed: baseline.parsed, forbiddenFixturesRejected: cases.length + 1 }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
