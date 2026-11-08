#!/usr/bin/env bash
# Gate 5 red runs re-done after the tasks moved into the package configs: apply one temporary
# edit, run the task-cache checks, restore. Usage (probe root, inside nix develop):
# evidence/2026-11-08/fix/item3/red.sh <name>
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
name=$1
out=evidence/2026-11-08/fix/item3
case $name in
  cli-inputs) file=apps/cli/vite.config.ts; edit="drop the declared CLI/package source inputs of @probe/cli#build" ;;
  env-undeclared) file=vite.config.ts; edit="drop env: ['PROBE_RELEASE'] from web:build" ;;
  root-vp) file=vite.config.ts; edit="web:build runs the root 'vp build' instead of 'vpx vp build'" ;;
  restore-listing) file=vite.config.ts; edit="drop the '!apps/web' input of web:build" ;;
  *) echo "unknown red run $name" >&2; exit 2 ;;
esac
cp "$file" "$out/.red.orig"
trap 'cp "$out/.red.orig" "$file"; rm -f "$out/.red.orig"' EXIT
case $name in
  cli-inputs) node -e '
const fs = require("node:fs");
const f = process.argv[1];
const s = fs.readFileSync(f, "utf8");
const t = s.replace(/          input: \[\n            \.\.\.toolchain,\n[^\]]*\],\n/, "          input: [...toolchain, \x27!.crust/**\x27],\n");
if (t === s) process.exit(3);
fs.writeFileSync(f, t);' "$file" ;;
  env-undeclared) sed -i "/env: \['PROBE_RELEASE'\],/d" "$file" ;;
  root-vp) sed -i "s/command: 'vpx vp build',/command: 'vp build',/" "$file" ;;
  restore-listing) sed -i "s/input: \[...inputs, '!apps\/web', '!apps\/web\/.svelte-kit\/\*\*'\],/input: [...inputs, '!apps\/web\/.svelte-kit\/**'],/" "$file" ;;
esac
cmp -s "$out/.red.orig" "$file" && { echo "edit did not apply"; exit 2; }
{
  echo "# temporary edit: $edit"
  diff "$out/.red.orig" "$file"
  echo "\$ node tooling/task-cache.mjs $out/red-$name"
  rm -rf "$out/red-$name"
  node tooling/task-cache.mjs "$out/red-$name" 2>&1
  echo "exit $?"
} > "$out/red-$name.log" 2>&1
tail -1 "$out/red-$name.log"
