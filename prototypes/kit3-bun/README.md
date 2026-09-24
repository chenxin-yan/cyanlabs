# Kit 3, Effect HttpApi and Query running on Bun

Part of the [combined disposable probe](../README.md). The owner [approved the official adapter path](https://github.com/chenxin-yan/os/issues/23#issuecomment-5805501779). `@sveltejs/adapter-node` produces the server, but the application runs on Bun. Exact versions and the active lockfile live at the probe root.

From this directory:

```sh
bash check-diagnostics.sh
bun run build
CHROMIUM_PATH=/path/to/working/chromium node node_modules/@playwright/test/cli.js test
```

The browser harness starts both the production-built Kit server and a separate Bun Effect API on ephemeral loopback ports, then cleans them up. It checks server-rendered API data, request-specific Kit fetch/cookie propagation, isolated Query caches, hydration without an initial duplicate read, mutation/invalidation, CLI/web sharing, payload rejection, client navigation and in-flight response draining under SIGINT/SIGTERM.

The synthetic counters/cookies and `/echo`/`/slow` endpoints are diagnostic scaffolding, not OS domain APIs, user accounts or authentication. Query timing/retry settings are fixture choices, not final product policies. The browser dependency guard emits a module inventory for evidence; do not deploy that diagnostic inventory as a public OS asset.

The adapter's default inferred protocol is HTTPS. The harness supplies a simulated HTTP proxy header and enables the documented `PROTOCOL_HEADER`; this does not establish trust for a production ingress. Kit 3 uses Vite configuration, `$app/tsconfig`, `$app/env` and `@sveltejs/kit/hooks`; this is not a Kit 2 fallback.

Checking uses TS7 via `svelte-check --tsgo --incremental`, with TS6 only as the compiler-API companion. The negative fixture sequence covers TS, Svelte script types, accessibility, syntax, and deletion cleanup. Non-incremental mode exposed stale generated-file diagnostics; the documented incremental mode passed the full sequence twice. No dependency patch or recurring cache-deletion wrapper is used. Kit's generated config retains `skipLibCheck`.

The cached Playwright browser lacked `libglib-2.0.so.0`; an already-installed Nix Chromium ran the full tests instead. This does not certify Safari, real phones or the bundled Playwright browser. See root `verification.log` for final results; earlier local logs are historical checkpoints. Private ingress, performance, Nix lifecycle and provider deployment remain separate decisions.
