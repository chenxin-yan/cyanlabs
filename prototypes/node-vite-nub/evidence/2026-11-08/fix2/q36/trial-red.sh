#!/usr/bin/env bash
# Red run for the report-only --tsgo-experimental-api trial (owner decision Q36): the trial checker
# is replaced by `true`, so every failing case must be reported as MISSED while the script still
# exits 0. Usage (probe root, inside nix develop): evidence/2026-11-08/fix2/q36/trial-red.sh
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
out=evidence/2026-11-08/fix2/q36
script=apps/web/check-diagnostics.sh
cp $script "$out/.check-diagnostics.sh.orig"
trap 'cp "$out/.check-diagnostics.sh.orig" $script; rm -f "$out/.check-diagnostics.sh.orig"' EXIT
sed -i 's|^  checker=(pnpm exec svelte-check --tsgo-experimental-api .*)$|  checker=(true)|' $script
{
  echo '# temporary edit: the trial checker is `true`'
  diff "$out/.check-diagnostics.sh.orig" $script
  echo "\$ $script $PWD/$out/trial-red --tsgo-experimental-api"
  rm -rf "$out/trial-red"
  $script "$PWD/$out/trial-red" --tsgo-experimental-api 2>&1
  status=$?
  echo "exit $status"
  missed=$(grep -c MISSED "$out/trial-red/trial.txt")
  echo "# MISSED lines: $missed (8 failing cases, 10 diagnostic expectations)"
  [[ $status == 0 && $missed -ge 8 ]] && echo 'TRIAL_REPORTS_MISSES' || echo 'TRIAL_RED_UNEXPECTED'
} > "$out/trial-red.log" 2>&1
tail -n 1 "$out/trial-red.log"
