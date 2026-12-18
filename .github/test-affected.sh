#!/usr/bin/env bash
set -euo pipefail

# One JS and one native lab. Paths arrive NUL-delimited, including both sides of moves.
check() {
  local expected=$1 actual
  shift
  actual=$(printf '%s\0' "$@" | bash .github/affected.sh js:alpha native:beta)
  if [[ ${actual//$'\n'/ } != "$expected" ]]; then
    printf 'Expected %s; got %s for %q\n' "$expected" "$actual" "$*" >&2
    exit 1
  fi
}

check 'root=none js=none alpha=false beta=true' labs/beta/Cargo.lock labs/beta/src/main.rs
check 'root=none js=code alpha=true beta=false' labs/alpha/src/index.ts
check 'root=none js=deps alpha=true beta=false' labs/alpha/apps/api/package.json
check 'root=none js=code alpha=true beta=true' labs/beta/new.rs labs/alpha/old.ts
check 'root=docs js=none alpha=false beta=false' README.md labs/alpha/docs/design.md
check 'root=full js=deps alpha=true beta=false' labs/beta-tools/src/main.rs pnpm-lock.yaml
check 'root=full js=deps alpha=true beta=true' .github/workflows/ci.yml
check 'root=none js=none alpha=false beta=true' .github/workflows/ci-beta.yml
check 'root=full js=deps alpha=true beta=true' unknown-root-input
check 'root=none js=none alpha=false beta=false' $'labs/other/src/file\nlabs/alpha/main.ts'
