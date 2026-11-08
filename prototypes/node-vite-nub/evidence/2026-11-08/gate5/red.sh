#!/usr/bin/env bash
# Red runs for gate 5: apply one temporary edit to vite.config.ts, run the task-cache checks,
# restore the config. Usage (probe root, inside nix develop): evidence/2026-11-08/gate5/red.sh <name>
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
name=$1
out=evidence/2026-11-08/gate5
cp vite.config.ts "$out/.vite.config.ts.orig"
trap 'cp "$out/.vite.config.ts.orig" vite.config.ts; rm -f "$out/.vite.config.ts.orig"' EXIT
case $name in
  cli-inputs) edit="drop the declared CLI/package source inputs of cli:build"
    sed -i "s|input: \[...inputs, 'apps/cli/src/\*\*', 'packages/\*/src/\*\*', 'packages/\*/package.json'\],|input: inputs,|" vite.config.ts ;;
  env-undeclared) edit="drop env: ['PROBE_RELEASE'] from web:build"
    sed -i "/env: \['PROBE_RELEASE'\],/d" vite.config.ts ;;
  root-vp) edit="web:build runs the root 'vp build' instead of 'vpx vp build'"
    sed -i "s/command: 'vpx vp build',/command: 'vp build',/" vite.config.ts ;;
  restore-listing) edit="drop '!apps/web' from web:build inputs"
    sed -i "s/'!apps\/web', '!apps\/web\/.svelte-kit\/\*\*'/'!apps\/web\/.svelte-kit\/**'/" vite.config.ts ;;
  *) echo "unknown red run $name" >&2; exit 2 ;;
esac
{
  echo "# temporary edit: $edit"
  diff "$out/.vite.config.ts.orig" vite.config.ts
  echo "\$ node tooling/task-cache.mjs $out/red-$name"
  rm -rf "$out/red-$name"
  node tooling/task-cache.mjs "$out/red-$name" 2>&1
  echo "exit $?"
} > "$out/red-$name.log" 2>&1
tail -1 "$out/red-$name.log"
