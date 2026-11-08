#!/usr/bin/env bash
# End-to-end check of gates 1-6 from a clean state (no node_modules, build output or task cache).
# Usage, from anywhere: nix develop 'path:<probe>' -c <probe>/verify.sh <log-dir>
# Each step writes <log-dir>/NN-<step>.log with the command and its exit status; the first
# failing step stops the run with its exit status. Step functions chain with `|| return 1`
# because errexit does not apply inside a function called from `cmd || step_status=$?`.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
logs=$(realpath -m "${1:?usage: verify.sh <log-dir>}")
rm -rf "$logs"
mkdir -p "$logs"
n=0

# Not `name`/`log`: nix develop exports derivation attributes such as `name`, a `local` copy
# stays exported, and Kit tasks fingerprint the whole environment.
step() {
  local step_name=$1 step_status=0 step_log
  shift
  n=$((n + 1))
  step_log=$(printf '%s/%02d-%s.log' "$logs" "$n" "$step_name")
  { echo "\$ $*"; "$@" || step_status=$?; echo "exit $step_status"; } > "$step_log" 2>&1
  echo "$(printf '%02d' "$n") $step_name: exit $step_status"
  if [[ $step_status != 0 ]]; then
    tail -n 30 "$step_log" >&2
    exit "$step_status"
  fi
}

# Toolchain: the Nix Node and pnpm only. Crust must use the Bun embedded in @crustjs/crust, so
# drop every PATH entry that holds a host `bun`.
[[ -n ${IN_NIX_SHELL:-} ]] || { echo "run inside nix develop 'path:.'" >&2; exit 1; }
PATH=$(printf %s "$PATH" | tr : '\n' | while read -r dir; do [[ -e $dir/bun ]] || printf '%s\n' "$dir"; done | paste -sd: -)
export PATH
toolchain() {
  node --version && pnpm --version && command -v node pnpm || return 1
  [[ $(node --version) == v26.* ]] || return 1
  [[ $(pnpm --version) == "$(node -p 'require("./package.json").engines.pnpm')" ]] || return 1
  [[ $(command -v node) == /nix/store/* && $(command -v pnpm) == /nix/store/* ]] || return 1
  ! command -v bun
}
step toolchain toolchain

# Clean state: dependencies, generated Kit files, build output, Playwright results, task cache.
clean() {
  local dir
  rm -rf node_modules apps/*/node_modules packages/*/node_modules apps/web/build apps/web/.svelte-kit \
    apps/web/test-results apps/cli/.crust tooling/.format-lint-* || return 1
  for dir in node_modules apps/{api,cli,web}/node_modules apps/web/build apps/web/.svelte-kit apps/cli/.crust; do
    [[ ! -e $dir ]] || return 1
  done
  echo 'removed node_modules (root, apps, packages), apps/web/{build,.svelte-kit,test-results}, apps/cli/.crust'
}
step clean clean

# Source manifest, compared at the end: every check that edits sources must restore them.
manifest() {
  find apps packages tooling vite.config.ts package.json pnpm-workspace.yaml pnpm-lock.yaml flake.lock \
    \( -name node_modules -o -name build -o -name .svelte-kit -o -name .crust -o -name test-results \) -prune \
    -o -type f -print0 | sort -z | xargs -0 sha256sum
}
manifest > "$logs/sources-before.sha256"

# Gate 1: frozen install (lockfile untouched), strict peers, physical and runtime identity.
frozen() {
  local before
  before=$(sha256sum pnpm-lock.yaml) || return 1
  pnpm install --frozen-lockfile --ignore-scripts || return 1
  [[ $(sha256sum pnpm-lock.yaml) == "$before" ]] && echo "lockfile unchanged: $before"
}
step install-frozen frozen
step peers-check bash -c 'pnpm peers check && pnpm -r peers check'
step identity node inspect-resolution.mjs

vp=node_modules/.bin/vp
# Gates 3, 4 and 6 (cached graph): typecheck, vp check, tooling tests (architecture and
# format/lint negatives), portable API tests, Kit sync > svelte-check > web build, crust build.
step tasks-ci "$vp" run ci
# Gate 3: SQL/migrations/restore/server against a disposable Postgres; CLI; Kit in Chromium.
step api-runtime "$vp" run api:test:runtime
step cli-runtime "$vp" run cli:test:runtime
step web-browser "$vp" run web:test
migrations() {
  local before generated
  before=$(find packages/db/migrations -type f | sort | xargs sha256sum) || return 1
  generated=$("$vp" run db:generate) || return 1
  echo "$generated"
  grep -q 'No schema changes' <<< "$generated" || return 1
  [[ $(find packages/db/migrations -type f | sort | xargs sha256sum) == "$before" ]] && echo 'migrations unchanged'
}
step db-generate-no-change migrations
# Gate 2: vpx source runs, source maps, watch, signals, bounded loader propagation.
step api-runner "$vp" run api:test:runner
step cli-runner "$vp" run cli:test:runner
# Gate 6: the crust build package run from a copy outside the repository.
step cli-artifact "$vp" run cli:test:artifact
# Gate 4: svelte-check --tsgo negative-to-positive diagnostics and stale cleanup.
step web-diagnostics apps/web/check-diagnostics.sh "$logs/diagnostics"
# Gate 5: Vite Task ordering, invalidation, restore, env, side effects, dev shutdown.
step task-cache node tooling/task-cache.mjs "$logs/task-cache"

manifest > "$logs/sources-after.sha256"
step sources-restored cmp "$logs/sources-before.sha256" "$logs/sources-after.sha256"
echo ALL_GATES_PASSED | tee "$logs/ALL_GATES_PASSED"
