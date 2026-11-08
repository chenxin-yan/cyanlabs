#!/usr/bin/env bash
# Red run: the API artifact tests without a build (dist removed), run directly with Vitest so the
# task's dependsOn build does not supply it. Usage (probe root, inside nix develop).
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../../../apps/api"
export PATH="$PWD/node_modules/.bin:$PATH"
rm -rf dist
../../with-postgres.sh vp test run --project artifact
