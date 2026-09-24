#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${PROBE_DATABASE_URL:?set the disposable loopback Postgres URL}"
: "${CHROMIUM_PATH:?set a working Chromium executable}"
test -f bun.lock
bun install --frozen-lockfile --ignore-scripts
bash tooling/format.sh
node_modules/.bin/oxlint --format=json --deny-warnings stack kit3-bun/src kit3-bun/*.ts packages tooling
bun run typecheck:tooling
bun test tooling/architecture.test.ts tooling/format-lint.test.ts
(cd stack && bun run typecheck && bun test runtime && bun run test:portable && bash restore.sh)
bun --bun packages/db/node_modules/drizzle-kit/bin.cjs generate --config=packages/db/drizzle.config.ts
bun --bun packages/db/node_modules/drizzle-kit/bin.cjs generate --config=packages/db/drizzle.config.ts
test "$(find packages/db/migrations -name migration.sql | wc -l)" -eq 1
grep -F 'CREATE TABLE "collection_probe_counters"' packages/db/migrations/*/migration.sql
grep -F 'CREATE TABLE "collection_probe_labels"' packages/db/migrations/*/migration.sql
(cd kit3-bun && bash check-diagnostics.sh && bun run build && node node_modules/@playwright/test/cli.js test)
bun tooling/cache.ts
echo ALL_BOUNDED_STACK_GATES_PASSED
