import { test } from "bun:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkArchitecture } from "./architecture.mjs";

test("architecture gate parses and rejects each prohibited edge, including Svelte and types", async () => {
  const root = mkdtempSync(join(tmpdir(), "os-architecture-"));
  function write(file: string, text: string) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  try {
    for (const [dir, name] of [
      ["apps/web", "web"],
      ["packages/tasks", "tasks"],
      ["packages/notes", "notes"],
      ["packages/api-client", "api-client"],
    ]) {
      write(
        dir + "/package.json",
        JSON.stringify({
          name: "@os/" + name,
          type: "module",
          exports: { ".": "./src/index.ts", "./server": "./src/server.ts" },
        }),
      );
      write(dir + "/src/index.ts", "export type Value = number;\n");
      write(dir + "/src/server.ts", "export const store = 1;\n");
      mkdirSync(join(root, "node_modules/@os"), { recursive: true });
      symlinkSync(join(root, dir), join(root, "node_modules/@os", name), "dir");
    }
    write(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: {
          paths: { "shortcut/*": ["./packages/tasks/src/*"], "local/*": ["./apps/web/src/*"] },
        },
      }),
    );
    write(
      "apps/web/src/allowed.ts",
      'import type { Value } from "@os/api-client"; import type { Value as Local } from "local/index"; export type Result = Value | Local;',
    );
    const baseline = await checkArchitecture(root);
    assert.equal(baseline.parsed, 9);
    const cases = [
      ["apps/web/src/bad.ts", 'import { store } from "@os/tasks/server";', /server implementation/],
      [
        "packages/notes/src/bad.ts",
        'export { store } from "@os/tasks/server";',
        /server implementation/,
      ],
      [
        "apps/web/src/bad.ts",
        'import { store } from "../../../packages/tasks/src/server.ts";',
        /non-canonical/,
      ],
      ["apps/web/src/bad.ts", 'import { store } from "shortcut/server";', /non-canonical/],
      [
        "apps/web/src/Bad.svelte",
        '<script lang="ts">import { store } from "@os/tasks/server";</script><p>{store}</p>',
        /server implementation/,
      ],
      [
        "apps/web/src/Bad.svelte",
        '<script module lang="ts">export { store } from "@os/tasks/server";</script>',
        /server implementation/,
      ],
      ["apps/web/src/bad.ts", 'void import("@os/tasks/server");', /server implementation/],
      [
        "apps/web/src/bad.ts",
        'const target = "@os/tasks/server"; void import(target);',
        /computed import/,
      ],
      ["apps/web/src/bad.ts", 'const store = require("@os/tasks/server");', /CommonJS/],
      [
        "apps/web/src/bad.ts",
        'type Store = import("@os/tasks/server").store;',
        /server implementation/,
      ],
      ["apps/web/src/Bad.svelte", '<script lang="ts">const = broken;</script>', /./],
    ] as const;
    for (const [file, text, reason] of cases) {
      write(file, text);
      await assert.rejects(() => checkArchitecture(root), reason, file);
      rmSync(join(root, file));
      assert.deepEqual(await checkArchitecture(root), baseline);
    }
    write(
      "packages/tasks/src/cycle.ts",
      'import type { Value } from "@os/notes"; export type A = Value;',
    );
    write(
      "packages/notes/src/cycle.ts",
      'import type { Value } from "@os/tasks"; export type B = Value;',
    );
    await assert.rejects(() => checkArchitecture(root), /workspace cycle/);
    console.log(
      JSON.stringify({
        allowedFilesParsed: baseline.parsed,
        forbiddenFixturesRejected: cases.length + 1,
      }),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
