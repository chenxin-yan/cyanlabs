import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
  cpSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";

mkdirSync(".turbo/runs", { recursive: true });
const cache = mkdtempSync(resolve(".turbo/cache-proof-"));
const isolated = mkdtempSync(join(tmpdir(), "os-cli-artifact-"));
const trace = join(isolated, "side-effects.log");
const dependency = "packages/counter/src/http.ts";
const original = readFileSync(dependency, "utf8");
type Task = {
  taskId: string;
  task: string;
  cache: { status: string };
  resolvedTaskDefinition: { cache: boolean };
  command: string;
};

async function run(phase: string, tasks = ["build", "typecheck", "check"]) {
  const before = new Set(readdirSync(".turbo/runs"));
  const child = Bun.spawn(
    [
      "bun",
      "node_modules/turbo/bin/turbo",
      "run",
      ...tasks,
      "--summarize",
      "--cache=local:rw",
      "--cache-dir",
      cache,
      "--env-mode=strict",
      "--no-color",
    ],
    {
      env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1", PROBE_EFFECT_LOG: trace },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  writeFileSync("evidence/cache-" + phase + ".log", stdout + stderr);
  assert.equal(code, 0, stdout + stderr);
  const files = readdirSync(".turbo/runs").filter((file) => !before.has(file));
  assert.equal(files.length, 1, "one new Turbo summary");
  const content = readFileSync(join(".turbo/runs", files[0]!), "utf8");
  writeFileSync("evidence/cache-" + phase + ".json", content);
  return (JSON.parse(content).tasks as Task[]).filter((task) => task.command);
}

try {
  const initial = await run("cold");
  assert.equal(initial.length, 4);
  assert(initial.every((task) => task.cache.status === "MISS"));
  for (const path of ["stack/dist", "stack/.crust/artifacts/skills", "kit3-bun/build"])
    rmSync(path, { recursive: true });
  const restored = await run("restored");
  assert(
    restored.every((task) => task.cache.status === "HIT"),
    JSON.stringify(restored),
  );
  assert(
    readFileSync("stack/.crust/artifacts/skills/stack-probe/commands/set.md", "utf8").includes(
      "value",
    ),
  );
  assert(readFileSync("kit3-bun/build/index.js", "utf8").length > 0);
  cpSync("stack/dist/cli.js", join(isolated, "cli.js"));
  const help = Bun.spawnSync(["bun", join(isolated, "cli.js"), "--help"], {
    cwd: isolated,
    env: { ...process.env, PROBE_RESOURCE_LOG: join(isolated, "resources.log") },
  });
  assert.equal(help.exitCode, 0, help.stderr.toString());
  assert.match(help.stdout.toString(), /stack-probe/);
  assert(!readdirSync(isolated).includes("resources.log"));

  writeFileSync(dependency, original + "\n// Disposable transitive-source invalidation probe.\n");
  const changed = await run("transitive-edit");
  assert(
    changed.every((task) => task.cache.status === "MISS"),
    JSON.stringify(changed),
  );
  for (const phase of ["external-first", "external-second"]) {
    const external = await run(phase, ["test:external"]);
    assert.equal(external.length, 1);
    assert.equal(external[0]!.resolvedTaskDefinition.cache, false);
  }
  assert.equal(readFileSync(trace, "utf8"), "executed\nexecuted\n");
  const config = JSON.parse(readFileSync("turbo.json", "utf8"));
  for (const name of ["generate", "migrate", "test:runtime", "test:web", "test:external", "dev"]) {
    assert.equal(config.tasks[name].cache, false, name);
  }
  console.log(
    "TURBO_TRANSITIVE_EDIT_MISSES_ARTIFACT_RESTORE_UNCACHED_EFFECTS_PACKAGED_CLI_HELP_OK",
  );
} finally {
  writeFileSync(dependency, original);
  rmSync(isolated, { recursive: true, force: true });
  rmSync(cache, { recursive: true, force: true });
}
