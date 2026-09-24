#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
files=(stack/*.ts stack/runtime stack/portable kit3-bun/src kit3-bun/*.ts
  packages/*/src packages/db/drizzle.config.ts tooling/*.ts tooling/*.mjs
  package.json stack/package.json kit3-bun/package.json packages/*/package.json
  turbo.json tsconfig.tooling.json .oxfmtrc.json .oxlintrc.json)
node node_modules/oxfmt/bin/oxfmt "${1:---check}" "${files[@]}"
