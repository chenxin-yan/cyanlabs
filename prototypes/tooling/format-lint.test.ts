import { test } from "bun:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

function run(args: string[]) {
  const result = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe" });
  return { code: result.exitCode, text: result.stdout.toString() + result.stderr.toString() };
}

test("npm/Node Oxfmt handles enabled Svelte, Oxlint catches TS script errors", () => {
  const dir = mkdtempSync(resolve("tooling/.format-lint-"));
  try {
    const component = join(dir, "Probe.svelte");
    writeFileSync(
      component,
      '<script lang="ts">let value=0;</script><button onclick={()=>value++}>{value}</button>',
    );
    const formatter = [
      "node",
      resolve("node_modules/oxfmt/bin/oxfmt"),
      "--config",
      resolve(".oxfmtrc.json"),
    ];
    const negative = run([...formatter, "--check", component]);
    assert.notEqual(negative.code, 0, negative.text);
    assert.match(negative.text, /Probe.svelte/);
    const formatted = run([...formatter, "--write", component]);
    assert.equal(formatted.code, 0, formatted.text);
    const positive = run([...formatter, "--check", component]);
    assert.equal(positive.code, 0, positive.text);
    const script = join(dir, "bad.ts");
    writeFileSync(script, "const value = 1; value = 2; console.log(value);");
    const lint = run([resolve("node_modules/.bin/oxlint"), "--deny", "correctness", script]);
    assert.notEqual(lint.code, 0, lint.text);
    assert.match(lint.text, /no-const-assign/);
    console.log("OXFMT_SVELTE_RED_GREEN_OXLINT_TS_REJECTION_OK");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
