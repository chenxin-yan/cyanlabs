#!/usr/bin/env bash
# Red runs for the ADR-0014 query policy test: apply one temporary edit to the web query code,
# rebuild apps/web, run only the policy test, restore. Usage (probe root, inside nix develop):
# evidence/2026-11-08/fix/item1/red.sh <name>
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
name=$1
out=evidence/2026-11-08/fix/item1
files=(apps/web/src/lib/counter.ts apps/web/src/routes/+page.server.ts)
for file in "${files[@]}"; do cp "$file" "$out/.$(basename "$file").orig"; done
trap 'for file in "${files[@]}"; do cp "$out/.$(basename "$file").orig" "$file"; rm -f "$out/.$(basename "$file").orig"; done' EXIT
counter=apps/web/src/lib/counter.ts
case $name in
  head-policy) edit="the previous policy from HEAD (staleTime 30 s, no poll, retry: false)"
    for file in "${files[@]}"; do git show "HEAD:prototypes/node-vite-nub/$file" > "$file"; done ;;
  ssr-retry) edit="SSR also retries"
    sed -i 's/const attempts = ssr ? read :/const attempts = false ? read :/' $counter ;;
  no-signal) edit="the read does not consume Query's AbortSignal"
    sed -i -e 's/queryFn: ({ signal }) => {/queryFn: () => {/' -e 's/5_000), { signal });/5_000));/' $counter ;;
  no-retry) edit="no browser retry"
    sed -i 's/times: 1,/times: 0,/' $counter ;;
  retry-any) edit="every failure is retried"
    sed -i 's/while: transient/while: () => true/' $counter ;;
  *) echo "unknown red run $name" >&2; exit 2 ;;
esac
{
  echo "# temporary edit: $edit"
  for file in "${files[@]}"; do diff "$out/.$(basename "$file").orig" "$file"; done
  echo '$ cd apps/web && pnpm run build > /dev/null && pnpm exec playwright test --grep "query policy" --reporter=list'
  (cd apps/web && pnpm run build > /dev/null && pnpm exec playwright test --grep 'query policy' --reporter=list) 2>&1
  echo "exit $?"
} > "$out/red-$name.log" 2>&1
tail -1 "$out/red-$name.log"
