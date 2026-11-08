#!/usr/bin/env bash
# Red run for the API pack guard: keep @probe/api-client external (as a `dependencies` entry would),
# run `vp pack` uncached, restore. `deps.onlyImport` must reject the workspace import.
# Usage (probe root, inside nix develop).
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
out=evidence/2026-11-08/fix/item2
config=apps/api/vite.config.ts
cp $config "$out/.vite.config.ts.orig"
trap 'cp "$out/.vite.config.ts.orig" $config; rm -f "$out/.vite.config.ts.orig"' EXIT
sed -i "s|    deps: {|    deps: {\n      neverBundle: [/^@probe\\\\//],|" $config
{
  echo '# temporary edit: workspace packages left external'
  diff "$out/.vite.config.ts.orig" $config
  echo '$ node_modules/.bin/vp run --no-cache @probe/api#build'
  node_modules/.bin/vp run --no-cache @probe/api#build 2>&1
  echo "exit $?"
} > "$out/pack-red.log" 2>&1
tail -1 "$out/pack-red.log"
