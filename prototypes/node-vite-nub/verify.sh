#!/usr/bin/env bash
# End-to-end check of gates 1-6 from a committed git tree (git status empty outside evidence/;
# VERIFY_ALLOW_DIRTY=1 allows a dirty tree for development runs) and clean build state (no
# node_modules, build output or task cache). Needs registry network access: pnpm deploy (step
# api-artifact) verifies registry metadata for its supply-chain policy, and `vp run` provisions
# the pinned pnpm when Vite+'s data dir lacks it. Host state is not reset: the pnpm store,
# ~/.local/share/vite-plus (where `vp run` provisions the `packageManager` pnpm and puts it first
# on task PATH; owner decision Q37, evidence/RESULTS.md) and the inherited environment.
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
# The host git, resolved before the filter below (its directory may also hold a host bun).
git=$(command -v git) || { echo 'git is required for the repository status check' >&2; exit 1; }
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

# Source manifest and repository status (evidence/ excluded), compared at the end: every check
# that edits sources must restore them and leave no new, deleted or modified tracked file.
manifest() {
  find apps packages tooling vite.config.ts package.json pnpm-workspace.yaml pnpm-lock.yaml flake.lock flake.nix \
    tsconfig.json with-postgres.sh inspect-resolution.mjs verify.sh \
    \( -name node_modules -o -name build -o -name .svelte-kit -o -name .crust -o -name dist -o -name test-results \) \
    -prune -o -type f -print0 | sort -z | xargs -0 sha256sum
}
repo_status() { "$git" status --porcelain --untracked-files=all -- . ':(exclude)evidence'; }
manifest > "$logs/sources-before.sha256"
repo_status > "$logs/repo-status-before.txt"
# The run proves the committed tree, so it starts from an empty status unless explicitly allowed.
repo_clean() {
  cat "$logs/repo-status-before.txt"
  if [[ ! -s $logs/repo-status-before.txt ]]; then echo 'git status empty (evidence/ excluded)'; return 0; fi
  if [[ ${VERIFY_ALLOW_DIRTY:-} == 1 ]]; then echo 'dirty tree allowed by VERIFY_ALLOW_DIRTY=1 (development run)'; return 0; fi
  echo 'dirty git tree: commit first, or set VERIFY_ALLOW_DIRTY=1 for a development run'
  return 1
}
step repo-clean repo_clean

# Clean build state: dependencies, generated Kit files, build output, Playwright results, task cache.
clean() {
  local dir
  rm -rf node_modules apps/*/node_modules packages/*/node_modules apps/web/build apps/web/.svelte-kit \
    apps/web/test-results apps/cli/.crust apps/api/dist tooling/.format-lint-* || return 1
  for dir in node_modules apps/{api,cli,web}/node_modules apps/web/build apps/web/.svelte-kit apps/cli/.crust apps/api/dist; do
    [[ ! -e $dir ]] || return 1
  done
  echo 'removed node_modules (root, apps, packages), apps/web/{build,.svelte-kit,test-results}, apps/cli/.crust, apps/api/dist'
}
step clean clean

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
# format/lint negatives), portable API tests, Kit sync > svelte-check > web build, crust build,
# API release build (vp pack).
step tasks-ci "$vp" run ci
# Gate 3: SQL/migrations/restore/server against a disposable Postgres; CLI; Kit and the API
# release build in Chromium, including the ADR-0014 query policy.
step api-runtime "$vp" run @probe/api#test:runtime
step cli-runtime "$vp" run @probe/cli#test:runtime
step web-browser "$vp" run web:test
migrations() {
  local before generated
  before=$(find packages/db/migrations -type f | sort | xargs sha256sum) || return 1
  generated=$("$vp" run @probe/db#generate) || return 1
  echo "$generated"
  grep -q 'No schema changes' <<< "$generated" || return 1
  [[ $(find packages/db/migrations -type f | sort | xargs sha256sum) == "$before" ]] && echo 'migrations unchanged'
}
step db-generate-no-change migrations
# Gate 2: vpx source runs, source maps, watch, signals, bounded loader propagation.
step api-runner "$vp" run @probe/api#test:runner
step cli-runner "$vp" run @probe/cli#test:runner
# Gate 6: the crust build package run from a copy outside the repository.
step cli-artifact "$vp" run @probe/cli#test:artifact
# Gate 2 production form: the API release build on plain Node, deployed with pnpm deploy --prod
# outside the repository, migrating the disposable cluster and serving from there.
step api-artifact "$vp" run @probe/api#test:artifact
# Gate 4: svelte-check --tsgo negative-to-positive diagnostics, stale cleanup, known-gap tripwires.
step web-diagnostics apps/web/check-diagnostics.sh "$logs/diagnostics"
# Not a gate (owner decision Q36): the same cases under svelte-check's experimental tsgo API,
# reported as caught or missed in diagnostics-trial/trial.txt; the step passes whatever it finds.
diagnostics_trial() {
  local trial_status=0
  apps/web/check-diagnostics.sh "$logs/diagnostics-trial" --tsgo-experimental-api || trial_status=$?
  echo "trial script exit $trial_status (report only)"
}
step web-diagnostics-trial diagnostics_trial
# Gate 5: Vite Task ordering, invalidation, restore, env, side effects, dev shutdown.
step task-cache node tooling/task-cache.mjs "$logs/task-cache"

manifest > "$logs/sources-after.sha256"
step sources-restored cmp "$logs/sources-before.sha256" "$logs/sources-after.sha256"
repo_status > "$logs/repo-status-after.txt"
step repo-status-unchanged diff "$logs/repo-status-before.txt" "$logs/repo-status-after.txt"
echo ALL_GATES_PASSED | tee "$logs/ALL_GATES_PASSED"
