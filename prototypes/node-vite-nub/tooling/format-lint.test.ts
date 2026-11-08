import { expect, it } from 'vite-plus/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Bundled Oxfmt/Oxlint through the project-local Vite+ CLI, using the root vite.config.ts blocks.
function vp(...args: string[]) {
  const result = spawnSync(resolve('node_modules/.bin/vp'), args, { encoding: 'utf8' });
  return { code: result.status, text: result.stdout + result.stderr };
}

it('vp fmt formats enabled Svelte red to green; vp lint rejects TS and Svelte script errors only', () => {
  const dir = mkdtempSync(resolve('tooling/.format-lint-'));
  try {
    const component = join(dir, 'Probe.svelte');
    writeFileSync(component, '<script lang="ts">let value=0;</script><button onclick={()=>value++}>{value}</button>');
    const negative = vp('fmt', '--check', component);
    expect(negative.code, negative.text).not.toBe(0);
    expect(negative.text).toMatch(/Probe\.svelte/);
    const formatted = vp('fmt', component);
    expect(formatted.code, formatted.text).toBe(0);
    const positive = vp('fmt', '--check', component);
    expect(positive.code, positive.text).toBe(0);

    const script = join(dir, 'bad.ts');
    writeFileSync(script, 'const value = 1; value = 2; console.log(value);\n');
    const lint = vp('lint', script);
    expect(lint.code, lint.text).not.toBe(0);
    expect(lint.text).toMatch(/no-const-assign/);

    // import/no-cycle with ignoreTypes: false also rejects a type-only cycle.
    writeFileSync(join(dir, 'a.ts'), "import type { B } from './b.ts';\nexport type A = B;\n");
    writeFileSync(join(dir, 'b.ts'), "import type { A } from './a.ts';\nexport type B = A | 1;\n");
    const cycle = vp('lint', join(dir, 'a.ts'), join(dir, 'b.ts'));
    expect(cycle.code, cycle.text).not.toBe(0);
    expect(cycle.text).toMatch(/no-cycle/);

    // Oxlint lints the <script> block of a Svelte file...
    const scriptBlock = join(dir, 'Script.svelte');
    writeFileSync(scriptBlock, '<script lang="ts">\n  const value = 1;\n  value = 2;\n</script>\n\n<p>{value}</p>\n');
    const svelteLint = vp('lint', scriptBlock);
    expect(svelteLint.code, svelteLint.text).not.toBe(0);
    expect(svelteLint.text).toMatch(/no-const-assign/);
    // ...but not its template: the same mistake in markup passes. svelte-check owns templates.
    const template = join(dir, 'Template.svelte');
    writeFileSync(
      template,
      '<script lang="ts">\n  const value = 1;\n</script>\n\n<button onclick={() => (value = 2)}>{value}</button>\n',
    );
    const templateLint = vp('lint', template);
    expect(templateLint.code, templateLint.text).toBe(0);
    console.log('VP_FMT_SVELTE_RED_GREEN_VP_LINT_SCRIPT_REJECTION_TEMPLATE_NOT_LINTED');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
