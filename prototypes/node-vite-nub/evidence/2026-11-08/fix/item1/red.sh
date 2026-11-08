#!/usr/bin/env bash
# Red runs for the ADR-0014 query policy test: apply one temporary edit to the web query code,
# run only the policy test through the current task (`vp run web:test`, which rebuilds apps/web
# and the API release build first), restore. `green` runs the same command without an edit.
# Usage (probe root, inside nix develop): evidence/2026-11-08/fix/item1/red.sh <name> [<log-dir>]
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
name=$1
out=${2:-evidence/2026-11-08/fix/item1}
mkdir -p "$out"
files=(apps/web/src/lib/counter.ts apps/web/src/routes/+page.server.ts)
for file in "${files[@]}"; do cp "$file" "$out/.$(basename "$file").orig"; done
trap 'for file in "${files[@]}"; do cp "$out/.$(basename "$file").orig" "$file"; rm -f "$out/.$(basename "$file").orig"; done' EXIT
counter=apps/web/src/lib/counter.ts
case $name in
  green) edit="none (green run)" ;;
  head-policy) edit="the previous policy from becc42d (staleTime 30 s, no poll, retry: false)"
    for file in "${files[@]}"; do git show "becc42d:prototypes/node-vite-nub/$file" > "$file"; done ;;
  ssr-retry) edit="SSR also retries"
    sed -i 's/const attempts = ssr ? read :/const attempts = false ? read :/' $counter ;;
  no-signal) edit="the read does not consume Query's AbortSignal"
    sed -i -e 's/queryFn: ({ signal }) => {/queryFn: () => {/' -e 's/5_000), { signal });/5_000));/' $counter ;;
  no-retry) edit="no browser retry"
    sed -i 's/times: 1,/times: 0,/' $counter ;;
  retry-any) edit="every failure is retried"
    sed -i 's/while: transient/while: () => true/' $counter ;;
  stale-zero) edit="staleTime 0: the hydrated data is stale on mount"
    sed -i 's/staleTime: 5_000,/staleTime: 0,/' $counter ;;
  retry-twice) edit="two browser retries"
    sed -i 's/times: 1,/times: 2,/' $counter ;;
  only-503) edit="only 503 is a transient status"
    sed -i 's/\[502, 503, 504\]/[503]/' $counter ;;
  no-transport) edit="transport failures are not transient"
    sed -i "s/error.reason._tag === 'TransportError' || //" $counter ;;
  *) echo "unknown red run $name" >&2; exit 2 ;;
esac
log=$out/red-$name.log
[[ $name == green ]] && log=$out/green.log
vp=node_modules/.bin/vp
{
  echo "# temporary edit: $edit"
  for file in "${files[@]}"; do diff "$out/.$(basename "$file").orig" "$file"; done
  echo "\$ $vp run web:test --grep 'query policy' --reporter=list"
  "$vp" run web:test --grep 'query policy' --reporter=list 2>&1
  echo "exit $?"
} > "$log" 2>&1
tail -1 "$log"
