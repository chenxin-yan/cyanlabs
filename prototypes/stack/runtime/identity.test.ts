import { test } from "bun:test";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import * as Effect from "effect/Effect";

test("every installed Effect consumer resolves the same runtime identity", async () => {
  const root = realpathSync(import.meta.resolve("effect/Effect").replace("file://", ""));
  const checked: string[] = [];
  const copies = new Set<string>();
  const modules = resolve("../node_modules");
  const manifests = [
    "package.json",
    "../kit3-bun/package.json",
    "../packages/api-client/package.json",
    "../packages/counter/package.json",
  ].map((p) => resolve(p));
  for await (const path of new Bun.Glob("**/package.json").scan({
    cwd: modules,
    onlyFiles: true,
    dot: true,
  })) {
    const packagePath = path.split("/node_modules/").at(-1)!;
    if (packagePath.split("/").length !== (packagePath.startsWith("@") ? 3 : 2)) continue;
    manifests.push(resolve(modules, path));
  }
  for (const file of manifests) {
    const pkg = await Bun.file(file).json();
    if (pkg.name === "effect") copies.add(realpathSync(file));
    if (!pkg.dependencies?.effect && !pkg.peerDependencies?.effect) continue;
    const entry = realpathSync(createRequire(file).resolve("effect/Effect"));
    assert.equal(entry, root, pkg.name);
    assert.equal((await import(entry)).runPromise, Effect.runPromise, pkg.name);
    checked.push(pkg.name);
  }
  for (const name of [
    "alchemy",
    "@crustjs/effect",
    "@effect/vitest",
    "@effect/sql-pg",
    "@effect/platform-bun",
    "drizzle-orm",
    "@os/api-client",
    "@probe/counter",
    "kit3-official-adapter-bun-probe",
  ]) {
    assert(checked.includes(name), "consumer not checked: " + name);
  }
  assert.equal(copies.size, 1);
  console.log(JSON.stringify({ effectCopies: [...copies], consumers: checked.sort() }, null, 2));
});

test("published integration entries import on Bun", async () => {
  for (const name of [
    "drizzle-orm/effect-postgres",
    "drizzle-orm/effect-schema",
    "@crustjs/core",
    "@crustjs/effect",
    "@crustjs/skills",
    "alchemy",
  ]) {
    assert(Object.keys(await import(name)).length > 0, name);
  }
});
