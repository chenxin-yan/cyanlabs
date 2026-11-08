#!/usr/bin/env bash
# Two config alternatives tried for gate 5, each with one temporary edit to vite.config.ts
# (restored on exit). Usage (probe root, inside nix develop): evidence/2026-11-08/gate5/observe.sh <case>
#   untracked-env: web:sync with untrackedEnv ['*'], then a changing *_TOKEN value
#   vp-exec:       web:sync through `vp exec` instead of `vpx`
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
backup=$(mktemp)
cp vite.config.ts "$backup"
trap 'cp "$backup" vite.config.ts; rm -f "$backup"' EXIT
vp=node_modules/.bin/vp
case $1 in
  untracked-env)
    sed -i "s|          input: \[...inputs, ...not(kitGenerated)\],|          untrackedEnv: ['*'],\n&|" vite.config.ts ;;
  vp-exec)
    sed -i "s|command: 'vpx svelte-kit sync',|command: 'vp exec svelte-kit sync',|" vite.config.ts ;;
  *) echo "unknown case $1" >&2; exit 2 ;;
esac
diff "$backup" vite.config.ts
for value in a a b; do
  echo "\$ PROBE_OBSERVE_TOKEN=$value vp run web:sync"
  PROBE_OBSERVE_TOKEN=$value "$vp" run web:sync 2>&1 | grep -E 'svelte-kit sync|vp run:'
  echo "exit ${PIPESTATUS[0]}"
done
