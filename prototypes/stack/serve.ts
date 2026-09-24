import { makeApi } from "./api.ts";

const web = makeApi();
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) =>
    new URL(request.url).pathname === "/__probe/stats"
      ? Response.json({ requests: web.requests(), reads: web.reads(), bun: Bun.version })
      : web.handler(request),
});
console.log("API_READY " + server.url);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await server.stop(false);
    await web.dispose();
    process.exit(0);
  });
}
