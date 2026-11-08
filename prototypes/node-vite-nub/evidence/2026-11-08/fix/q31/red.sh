#!/usr/bin/env bash
# Red runs for the --tsgo gap tripwire (owner decision Q31): simulate a gap disappearing, run the
# diagnostic sequence, restore. Usage (probe root, inside nix develop): evidence/2026-11-08/fix/q31/red.sh <name> [<log-dir>]
#   gate-catches: step 12 keeps the relative import, so --tsgo reports the prop error (an upstream fix)
#   comparison-silent: the TS6 comparison no longer reports the case
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
name=$1
out=${2:-evidence/2026-11-08/fix/q31}
mkdir -p "$out"
script=apps/web/check-diagnostics.sh
cp $script "$out/.check-diagnostics.sh.orig"
trap 'cp "$out/.check-diagnostics.sh.orig" $script; rm -f "$out/.check-diagnostics.sh.orig"' EXIT
case $name in
  gate-catches) sed -i -e "s|sed -i -e \"s#'../../lib/BadgeRenamed.svelte'#'\\\\#lib/BadgeRenamed.svelte'#\" -e|sed -i -e|" \
      -e '/^grep -qF "#lib\/BadgeRenamed.svelte" "\$page"$/d' $script ;;
  comparison-silent) sed -i 's|    pnpm exec svelte-check --tsconfig ./tsconfig.json --fail-on-warnings \|\| standard=\$?;|    true \|\| standard=$?;|' $script ;;
  *) echo "unknown red run $name" >&2; exit 2 ;;
esac
{
  echo "# temporary edit ($name):"
  diff "$out/.check-diagnostics.sh.orig" $script
  echo "\$ $script $PWD/$out/red-$name"
  rm -rf "$out/red-$name"
  $script "$PWD/$out/red-$name" 2>&1
  echo "exit $?"
} > "$out/red-$name.log" 2>&1
tail -1 "$out/red-$name.log"
