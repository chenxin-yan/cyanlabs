import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { test, expect } from "@playwright/test";

const exec = promisify(execFile);

function startServer(file: string, env: NodeJS.ProcessEnv = {}) {
  const child = spawn("bun", [file], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      SHUTDOWN_TIMEOUT: "3",
      PROTOCOL_HEADER: "x-forwarded-proto",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stderr.on("data", (chunk) => {
    logs += chunk;
  });
  const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  const ready = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Startup timed out: " + logs)), 10_000);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("Early exit: " + logs));
    });
    child.stdout.on("data", (chunk) => {
      logs += chunk;
      const match = logs.match(/(?:Listening on|API_READY) (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]!);
      }
    });
  });
  return { child, ready, exited, logs: () => logs };
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(
    "production Bun SSR, hydration, navigation, POST and draining " + signal,
    async ({ browser, request }) => {
      const context = await browser.newContext({
        extraHTTPHeaders: { "x-forwarded-proto": "http" },
      });
      const backend = startServer("../stack/serve.ts");
      let server: ReturnType<typeof startServer> | undefined;
      try {
        const apiUrl = await backend.ready;
        server = startServer("probe-server.mjs", { PROBE_API_URL: apiUrl });
        const base = await server.ready;
        for (const [owner, value] of [
          ["alpha", 11],
          ["beta", 22],
        ] as const) {
          expect(
            (
              await request.post(apiUrl + "/value", {
                headers: { cookie: "probe=" + owner },
                data: { value },
              })
            ).ok(),
          ).toBe(true);
        }
        const [alpha, beta] = await Promise.all(
          ["alpha", "beta"].map(async (owner) => {
            const response = await request.get(base, {
              headers: { cookie: "probe=" + owner, "x-forwarded-proto": "http" },
            });
            expect(response.status()).toBe(200);
            return response.text();
          }),
        );
        expect(alpha).toContain('data-testid="owner">alpha');
        expect(beta).toContain('data-testid="owner">beta');
        expect(alpha).toContain('data-testid="hydrated">false');
        expect(alpha).toContain('data-testid="api-owner">alpha');
        expect(beta).toContain('data-testid="api-owner">beta');
        expect(alpha).toContain('data-testid="api-value">11');
        expect(beta).toContain('data-testid="api-value">22');

        await context.addCookies([{ name: "probe", value: "browser", url: base }]);
        const page = await context.newPage();
        const errors: string[] = [];
        const browserReads: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        page.on("request", (r) => {
          if (r.method() === "GET" && new URL(r.url()).pathname === "/api/value")
            browserReads.push(r.url());
        });
        await page.goto(base);
        await expect(page.getByTestId("owner")).toHaveText("browser");
        await expect(page.getByTestId("hydrated")).toHaveText("true");
        await expect(page.getByTestId("api-value")).toHaveText("0");
        await expect(page.getByTestId("api-owner")).toHaveText("browser");
        expect(browserReads).toEqual([]);
        expect((await (await request.get(apiUrl + "/__probe/stats")).json()).reads).toEqual({
          alpha: 1,
          beta: 1,
          browser: 1,
        });
        await page.getByRole("button", { name: "Set API 42" }).click();
        await expect(page.getByTestId("mutation-status")).toHaveText("success");
        await expect(page.getByTestId("api-value")).toHaveText("42");
        expect(browserReads).toHaveLength(1);
        expect((await (await request.get(apiUrl + "/__probe/stats")).json()).reads.browser).toBe(2);

        const cliEnv = { ...process.env, PROBE_API_URL: base + "/api" };
        const written = await exec("bun", ["../stack/cli.ts", "set", "7"], { env: cliEnv });
        expect(written.stderr).toBe("");
        expect(JSON.parse(written.stdout)).toEqual({ owner: "anonymous", value: 7 });
        await context.clearCookies();
        await page.goto(base);
        await expect(page.getByTestId("api-owner")).toHaveText("anonymous");
        await expect(page.getByTestId("api-value")).toHaveText("7");
        await page.getByRole("button", { name: "Set API 42" }).click();
        await expect(page.getByTestId("mutation-status")).toHaveText("success");
        const readBack = await exec("bun", ["../stack/cli.ts", "get"], { env: cliEnv });
        expect(readBack.stderr).toBe("");
        expect(JSON.parse(readBack.stdout)).toEqual({ owner: "anonymous", value: 42 });
        await page.getByRole("button", { name: "Count 0" }).click();
        await expect(page.getByRole("button", { name: "Count 1" })).toBeVisible();
        await page.getByRole("button", { name: "Send JSON" }).click();
        await expect(page.getByTestId("echoed")).toHaveText("42");
        await page.evaluate(() => {
          Reflect.set(window, "probeNav", "same document");
        });
        await page.getByRole("link", { name: "Other page" }).click();
        await expect(page.getByRole("heading", { name: "Other page" })).toBeVisible();
        expect(await page.evaluate(() => Reflect.get(window, "probeNav"))).toBe("same document");
        expect(errors).toEqual([]);
        await context.close();

        expect(
          (await request.post(base + "/api/value", { data: { value: "invalid" } })).status(),
        ).toBe(400);
        const echo = await request.post(base + "/echo", { data: { value: 1 } });
        expect(await echo.json()).toEqual({ value: 1, bun: "1.4.2" });
        expect((await request.post(base + "/echo", { data: { value: "invalid" } })).status()).toBe(
          400,
        );

        const slow = await fetch(base + "/slow");
        const reader = slow.body!.getReader();
        const first = await reader.read();
        let body = new TextDecoder().decode(first.value);
        expect(body).toContain("started");
        expect(body).not.toContain("finished");
        const deadline = setTimeout(() => server?.child.kill("SIGKILL"), 5_000);
        try {
          server.child.kill(signal);
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            body += new TextDecoder().decode(chunk.value);
          }
          expect(body).toBe("started\nfinished\n");
          expect(await server.exited).toEqual({ code: 0, signal: null });
        } finally {
          clearTimeout(deadline);
        }
        expect(server.logs()).toContain("DRAINED_" + signal);
        const apiDeadline = setTimeout(() => backend.child.kill("SIGKILL"), 5_000);
        try {
          backend.child.kill("SIGTERM");
          expect(await backend.exited).toEqual({ code: 0, signal: null });
        } finally {
          clearTimeout(apiDeadline);
        }
        console.log(
          JSON.stringify({
            bun: "1.4.2",
            chromium: browser.version(),
            signal,
            drained: true,
            sharedApi: true,
            duplicateHydrationReads: 0,
          }),
        );
      } finally {
        await context.close();
        for (const running of [server, backend]) {
          if (running && running.child.exitCode === null && running.child.signalCode === null)
            running.child.kill("SIGKILL");
        }
      }
    },
  );
}
