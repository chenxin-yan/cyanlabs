import { execFileSync, spawnSync } from 'node:child_process';
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { Schema } from 'effect';
import { expect, it } from 'vite-plus/test';
import { configDefaults } from 'vite-plus/test/config';

import { packageTests } from '../../vite.shared.ts';

it('includes every Cy test in the lab plan and exposes a local test script for each suite', () => {
  // Vite expands the lab script into steps that include builds as well as tests.
  const task = Schema.Struct({ name: Schema.String, package: Schema.String });
  const step = Schema.Struct({ plan: Schema.Record(Schema.String, task) });
  const plan = Schema.Struct({ 'labs/cy#test': Schema.Struct({ steps: Schema.Array(step) }) });
  const readPlan = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ plan })));
  const json = execFileSync('vp', ['run', '--dry-run', '--json', 'test'], { encoding: 'utf8' });
  const { steps } = readPlan(json).plan['labs/cy#test'];

  const root = resolve('../..');
  const selected = new Set<string>();
  for (const { name, package: dir } of steps.flatMap(entry => Object.values(entry.plan))) {
    if (name !== 'test:task') {
      continue;
    }
    const cwd = join(root, dir);
    const manifest: unknown = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
    expect(manifest, `${dir} needs a test script`).toHaveProperty('scripts.test', expect.stringMatching(/\S/));
    for (const file of globSync(packageTests.include, { cwd })) {
      selected.add(join(dir, file));
    }
  }

  // Include orphaned repository tests, but leave sibling labs to their own runners.
  const files = globSync(configDefaults.include, {
    cwd: root,
    exclude: [...configDefaults.exclude, '**/dist/**', 'labs/!(cy)/**'],
  });
  expect(
    files.filter(file => !selected.has(file)),
    'Check test:task and the test/{unit,runtime} layout',
  ).toEqual([]);
});

it('rejects registry versions of private packages and dependencies between labs before install', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'cy-workspaces-'));
  try {
    writeFileSync(join(cwd, 'package.json'), '{"name":"root","private":true}');
    writeFileSync(join(cwd, 'pnpm-workspace.yaml'), 'packages: [labs/*, labs/*/packages/*]\n');
    mkdirSync(join(cwd, 'labs/cy/packages/core'), { recursive: true });
    mkdirSync(join(cwd, 'labs/other'));
    writeFileSync(join(cwd, 'labs/cy/package.json'), '{"name":"cy","private":true}');
    writeFileSync(join(cwd, 'labs/cy/packages/core/package.json'), '{"name":"@cy/core","private":true}');
    const check = () =>
      spawnSync(process.execPath, [resolve('../../scripts/check-workspaces.ts')], { cwd, encoding: 'utf8' });
    const other = join(cwd, 'labs/other/package.json');
    writeFileSync(other, '{"name":"other","private":true,"dependencies":{"@cy/core":"workspace:*"}}');
    expect(check().stderr).toContain('cross-lab dependency');
    for (const alias of ['workspace:@cy/core@*', 'npm:@cy/core@1.0.0', 'workspace:cy@*', 'npm:cy']) {
      writeFileSync(other, JSON.stringify({ name: 'other', private: true, dependencies: { alias } }));
      expect(check().stderr, alias).toContain('cross-lab dependency');
    }
    writeFileSync(other, '{"name":"other"}');
    expect(check().stderr).toContain('expected a private package');
    writeFileSync(other, '{"name":"other","private":true,"dependencies":{"alias":"npm:@cycle/core@1"}}');
    const manifest = join(cwd, 'labs/cy/package.json');
    writeFileSync(manifest, '{"name":"cy","private":true,"devDependencies":{"@cy/core":"latest"}}');
    expect(check().stderr).toContain('must use workspace:*');
    writeFileSync(manifest, '{"name":"cy","private":true,"devDependencies":{"alias":"npm:@cy/core@1"}}');
    expect(check().stderr).toContain('must use workspace:*');
    writeFileSync(manifest, '{"name":"cy","private":true,"devDependencies":{"@cy/core":"workspace:*"}}');
    expect(check().status).toBe(0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

it('Oxlint rejects server and test imports, type-only cycles and CommonJS loaders but permits ESM', () => {
  const fixture = mkdtempSync('packages/fixture-');
  const dir = join(fixture, 'src');
  try {
    mkdirSync(dir);
    writeFileSync(join(dir, 'a.ts'), "import type { B } from './b.ts';\nexport type A = B;\n");
    writeFileSync(join(dir, 'b.ts'), "import type { A } from './a.ts';\nexport type B = A | 1;\n");
    writeFileSync(join(dir, 'require.ts'), 'require("node:fs");');
    writeFileSync(join(dir, 'alias.ts'), 'import { createRequire as load } from "node:module"; load(import.meta.url);');
    writeFileSync(join(dir, 'server.ts'), 'export * from "@cy/core/server";');
    writeFileSync(join(dir, 'helper.ts'), 'void import("@cy/testing/host");');
    writeFileSync(join(dir, 'valid.ts'), 'import { isBuiltin } from "node:module"; isBuiltin("fs");');
    const lint = spawnSync('vp', ['lint', '--format=unix', dir], { encoding: 'utf8' });
    expect(lint.status, lint.stdout + lint.stderr).toBe(1);
    expect(lint.stdout).toContain('no-cycle');
    expect(lint.stdout).toContain('no-require-imports');
    for (const file of ['alias', 'server', 'helper']) {
      expect(lint.stdout).toMatch(new RegExp(`${file}.ts:.*no-restricted-imports`));
    }
    expect(lint.stdout).not.toContain('valid.ts:');
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
