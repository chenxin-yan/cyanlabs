import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { join, matchesGlob, relative } from 'node:path';

import { Schema } from 'effect';
import { configDefaults } from 'vite-plus/test/config';

import { packageTests } from '../vite.shared.ts';

const hasTest = Schema.is(Schema.Struct({ scripts: Schema.Struct({ test: Schema.NonEmptyString }) }));

// Vite expands the lab's test script into a nested plan, including build prerequisites.
const task = Schema.Struct({ name: Schema.String, package: Schema.String });
const step = Schema.Struct({ plan: Schema.Record(Schema.String, task) });
const plan = Schema.Struct({ 'labs/cy#test': Schema.Struct({ steps: Schema.Array(step) }) });
const readPlan = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ plan })));

export function checkTests(root: string, suites: Array<string>) {
  for (const file of globSync(configDefaults.include, {
    cwd: root,
    exclude: [...configDefaults.exclude, '**/dist/**', 'labs/!(cy)/**'],
  })) {
    const dir = suites.find(path => file.startsWith(`${path}/test/`));
    if (!dir || !packageTests.include.some(pattern => matchesGlob(relative(dir, file), pattern))) {
      throw new Error(`${file}: undiscovered test; check the package's test:task and test/{unit,runtime} layout`);
    }
    const manifest: unknown = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
    if (!hasTest(manifest)) {
      throw new Error(`${dir} needs a test script`);
    }
  }
}

if (import.meta.main) {
  const json = execFileSync('vp', ['run', '--dry-run', '--json', 'test'], { encoding: 'utf8' });
  const { steps } = readPlan(json).plan['labs/cy#test'];
  const tasks = steps.flatMap(entry => Object.values(entry.plan));
  checkTests(
    '../..',
    tasks.flatMap(entry => (entry.name === 'test:task' ? [entry.package] : [])),
  );
}
