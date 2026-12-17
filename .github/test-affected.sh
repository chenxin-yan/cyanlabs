#!/usr/bin/env bash
set -euo pipefail

# Match git diff --no-renames --name-only -z, including both sides of moves.
check() {
  local expected=$1 actual
  shift
  actual=$(printf '%s\0' "$@" | bash .github/affected.sh cy)
  if [[ $actual != "cy=$expected" ]]; then
    printf 'Expected cy=%s, got %s for %q\n' "$expected" "$actual" "$*" >&2
    exit 1
  fi
}

check false README.md docs/agents/domain.md labs/cy/README.md labs/cy/docs/adr/decision.md
check false labs/other/src/main.ts labs/cy-tools/src/main.ts .github/workflows/ci-other.yml
check false $'labs/other/src/file\nlabs/cy/src/file.ts'
check true labs/cy/packages/core/src/index.ts
check true labs/other/renamed.ts labs/cy/deleted.ts
check true labs/other/src/main.ts pnpm-lock.yaml
check true flake.nix
check true .github/workflows/ci.yml
check true .github/workflows/ci-cy.yml
check true .github/actions/setup/action.yml
check true unknown-root-input

# Ensure two lab outputs remain independent in the same run.
results=$(printf '%s\0' labs/other/src/main.ts | bash .github/affected.sh cy other)
[[ $results == $'cy=false\nother=true' ]]
