import { test } from "bun:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApi } from "../api.ts";

test("typed CLI over HttpApi, inert help/skills, streams and SIGINT finalizers", async () => {
  const web = makeApi();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => web.handler(request),
  });
  const dir = mkdtempSync(join(tmpdir(), "os-stack-cli-"));
  const marker = join(dir, "resources.log");
  const env = { ...process.env, PROBE_API_URL: server.url.toString(), PROBE_RESOURCE_LOG: marker };
  const children: ReturnType<typeof Bun.spawn>[] = [];
  async function invoke(file: string, args: string[] = []) {
    const child = Bun.spawn(["bun", file, ...args], {
      env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    children.push(child);
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { code, stdout, stderr };
  }
  try {
    const help = await invoke("cli.ts", ["--help"]);
    assert.equal(help.code, 0, help.stderr);
    assert(help.stdout.includes("get") && help.stdout.includes("set"));
    assert.equal(help.stderr, "");
    assert(!existsSync(marker), "help must not acquire resources");
    const skills = await invoke("generate-skills.ts");
    assert.equal(skills.code, 0, skills.stderr);
    const files: string[] = JSON.parse(skills.stdout);
    assert(files.includes("stack-probe/commands/set.md"));
    assert(
      readFileSync(".crust/artifacts/skills/stack-probe/commands/set.md", "utf8").includes("value"),
    );
    assert(!existsSync(marker), "generation imports must stay inert");
    assert.equal(web.requests(), 0);

    const invalid = await invoke("cli.ts", ["set", "not-a-number"]);
    assert.notEqual(invalid.code, 0);
    assert.equal(invalid.stdout, "");
    assert(invalid.stderr.length > 0);
    assert(!existsSync(marker), "invalid input must not acquire resources");
    for (const [args, value] of [
      [["get"], 0],
      [["set", "42"], 42],
      [["get"], 42],
    ] as const) {
      const result = await invoke("cli.ts", [...args]);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stderr, "");
      assert.deepEqual(JSON.parse(result.stdout), { value, owner: "anonymous" });
    }
    assert.equal(web.requests(), 3);
    assert.equal(readFileSync(marker, "utf8"), "acquired\nreleased\n".repeat(3));

    const waiting = Bun.spawn(["bun", "cli.ts", "wait"], {
      env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    children.push(waiting);
    const reader = waiting.stderr.getReader();
    let text = "";
    while (!text.includes("READY_FOR_SIGINT")) {
      const chunk = await reader.read();
      assert(!chunk.done, "CLI exited before resource acquisition");
      text += new TextDecoder().decode(chunk.value);
    }
    reader.releaseLock();
    waiting.kill("SIGINT");
    assert.equal(await waiting.exited, 130);
    assert.equal(await new Response(waiting.stdout).text(), "");
    assert.equal(readFileSync(marker, "utf8"), "acquired\nreleased\n".repeat(4));
    console.log("CLI_HTTP_HELP_SKILLS_STREAMS_SIGINT_FINALIZERS_OK");
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
    await server.stop(true);
    await web.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
}, 15_000);
