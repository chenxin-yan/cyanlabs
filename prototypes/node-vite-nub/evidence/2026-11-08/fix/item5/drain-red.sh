#!/usr/bin/env bash
# Red run for the API in-flight drain check: shrink the host's graceful shutdown timeout to 1 ms,
# run the runtime serve tests, restore. Usage (probe root, inside nix develop).
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
# The local vp, as `vp run` and package scripts provide it.
export PATH="$PWD/node_modules/.bin:$PATH"
out=evidence/2026-11-08/fix/item5
main=apps/api/src/main.ts
cp $main "$out/.main.ts.orig"
trap 'cp "$out/.main.ts.orig" $main; rm -f "$out/.main.ts.orig"' EXIT
sed -i "s/gracefulShutdownTimeout: '5 seconds'/gracefulShutdownTimeout: '1 millis'/" $main
{
  echo '# temporary edit: gracefulShutdownTimeout 1 ms'
  diff "$out/.main.ts.orig" $main
  echo '$ cd apps/api && ../../with-postgres.sh vp test run --project runtime test/runtime/serve.test.ts'
  (cd apps/api && ../../with-postgres.sh vp test run --project runtime test/runtime/serve.test.ts) 2>&1
  echo "exit $?"
} > "$out/drain-red.log" 2>&1
tail -1 "$out/drain-red.log"
