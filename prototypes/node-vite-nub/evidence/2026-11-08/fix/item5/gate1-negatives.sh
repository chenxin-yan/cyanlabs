#!/usr/bin/env bash
# Gate 1 negatives re-run on the current lockfile, in a scratch copy of the workspace manifests
# (the worktree is untouched). Usage (probe root, inside nix develop):
#   evidence/2026-11-08/fix/item5/gate1-negatives.sh <log-dir>
# 1. Without the peer exception: `pnpm peers check` on the current lockfile and a fresh install
#    (lockfile deleted) must fail with exactly the five approved consumers.
# 2. With the exception: a workspace consumer whose peer is vite@^7 must still be rejected by a
#    strict install and by `pnpm -r peers check`.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
logs=$(realpath -m "$1")
mkdir -p "$logs"
probe=$PWD
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
copy() {
  rm -rf "$scratch/ws" && mkdir "$scratch/ws"
  (cd "$probe" && cp --parents package.json pnpm-workspace.yaml pnpm-lock.yaml apps/*/package.json packages/*/package.json "$scratch/ws")
}
run() { # run <log> <cmd...> in the scratch workspace
  local out=$logs/$1 status=0; shift
  { echo "\$ (scratch copy) $*"; (cd "$scratch/ws" && "$@") || status=$?; echo "exit $status"; } > "$out" 2>&1
  echo "$out: exit $status"
  return $status
}
consumers() { grep -oE '^ +(@?[a-z0-9./-]+@[0-9][^ ]*)$' "$1" | tr -d ' ' | LC_ALL=C sort -u; }
expected=$'@sveltejs/kit@3.1.1\n@sveltejs/vite-plugin-svelte@7.3.1\n@vitest/mocker@5.1.0\nvitefu@1.1.3\nvitest@5.1.0'
failed=0
drop_exception() {
  node -e '
const fs = require("node:fs");
const s = fs.readFileSync("pnpm-workspace.yaml", "utf8");
const t = s.replace(/^peerDependencyRules:\n(  .*\n)+/m, "");
if (t === s) process.exit(1);
fs.writeFileSync("pnpm-workspace.yaml", t);'
}

# 1a. current lockfile, exception removed: install from the lockfile, then the peer check.
copy
(cd "$scratch/ws" && drop_exception) || { echo 'could not drop the exception'; exit 1; }
diff "$probe/pnpm-workspace.yaml" "$scratch/ws/pnpm-workspace.yaml" > "$logs/no-exception-workspace.diff"
run no-exception-frozen-install.log pnpm install --frozen-lockfile --ignore-scripts
run no-exception-peers-check.log bash -c 'pnpm peers check && pnpm -r peers check' && failed=1
[[ $(consumers "$logs/no-exception-peers-check.log") == "$expected" ]] || { echo 'peers check: consumers differ' | tee -a "$logs/summary.txt"; failed=1; }
# 1b. fresh strict install without the exception.
rm -rf "$scratch/ws/node_modules" "$scratch/ws/pnpm-lock.yaml" "$scratch/ws"/{apps,packages}/*/node_modules
run no-exception-fresh-install.log pnpm install --ignore-scripts && failed=1
grep -q ERR_PNPM_PEER_DEP_ISSUES "$logs/no-exception-fresh-install.log" || failed=1
[[ $(consumers "$logs/no-exception-fresh-install.log") == "$expected" ]] || { echo 'fresh install: consumers differ' | tee -a "$logs/summary.txt"; failed=1; }

# 2. exception kept, current lockfile, plus a vite@^7 consumer.
copy
mkdir -p "$scratch/ws/packages/vite7-probe" "$scratch/ws/packages/vite7-host"
echo '{ "name": "@probe/vite7-probe", "version": "0.0.0", "private": true, "peerDependencies": { "vite": "^7.0.0" } }' > "$scratch/ws/packages/vite7-probe/package.json"
echo '{ "name": "@probe/vite7-host", "private": true, "dependencies": { "@probe/vite7-probe": "workspace:*", "vite": "catalog:" } }' > "$scratch/ws/packages/vite7-host/package.json"
run vite7-install.log pnpm install --ignore-scripts && failed=1
grep -q 'ERR_PNPM_PEER_DEP_ISSUES' "$logs/vite7-install.log" || failed=1
[[ $(consumers "$logs/vite7-install.log") == '@probe/vite7-probe@0.0.0' ]] || { echo 'vite7 install: consumers differ' | tee -a "$logs/summary.txt"; failed=1; }
run vite7-peers-check.log pnpm -r peers check && failed=1
grep -q 'vite7-probe' "$logs/vite7-peers-check.log" || failed=1

echo "negatives behaved as expected: $([[ $failed == 0 ]] && echo yes || echo no)" | tee -a "$logs/summary.txt"
exit $failed
