import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vite-plus/test';

it('the repository lint configuration permits ESM but rejects CommonJS loaders', () => {
  const dir = mkdtempSync('test/runtime/fixture-');
  try {
    const invalid = [
      ['require', 'require("node:fs");', 'no-require-imports'],
      ['equals', 'import fs = require("node:fs");', 'no-require-imports'],
      ['named', 'import { createRequire } from "node:module";', 'no-restricted-imports'],
      ['alias', 'import { createRequire as load } from "node:module";', 'no-restricted-imports'],
      ['reexport', 'export { createRequire as load } from "module";', 'no-restricted-imports'],
      ['namespace', 'import * as m from "node:module"; m.createRequire(import.meta.url);', 'no-restricted-properties'],
      ['computed', 'import m from "node:module"; m["createRequire"](import.meta.url);', 'no-restricted-properties'],
    ] as const;
    for (const [name, code] of invalid) {
      writeFileSync(join(dir, `${name}.ts`), code);
    }
    writeFileSync(
      join(dir, 'valid.ts'),
      'import { isBuiltin } from "node:module"; isBuiltin("fs"); void import("node:fs");',
    );
    const lint = spawnSync('vp', ['lint', '--format=unix', dir], { encoding: 'utf8' });
    const output = lint.stdout + lint.stderr;
    expect(lint.status, output).toBe(1);
    for (const [name, , rule] of invalid) {
      expect(output, name).toMatch(new RegExp(`${name}\\.ts:.*Error/.*${rule}`));
    }
    expect(output).not.toContain('/valid.ts:');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
