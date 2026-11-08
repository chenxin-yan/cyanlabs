#!/usr/bin/env bash
# Install round after a dependency change: frozen install from clean node_modules (lockfile must
# stay byte-identical), strict peer checks, physical/runtime identity, lockfile diff vs HEAD.
# Usage (probe root, inside nix develop): evidence/2026-11-08/fix/install-round.sh <log-dir>
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
L=evidence/2026-11-08/fix/log.sh
D=$1
frozen() {
  rm -rf node_modules apps/*/node_modules packages/*/node_modules
  local before; before=$(sha256sum pnpm-lock.yaml)
  pnpm install --frozen-lockfile --ignore-scripts || return 1
  [[ $(sha256sum pnpm-lock.yaml) == "$before" ]] && echo "lockfile unchanged: $before"
}
export -f frozen
$L "$D/install-frozen.log" bash -c frozen
$L "$D/peers-check.log" bash -c 'pnpm peers check && pnpm -r peers check'
$L "$D/physical-runtime-resolution.log" node inspect-resolution.mjs
$L "$D/lockfile-diff.log" git diff HEAD -- pnpm-lock.yaml
