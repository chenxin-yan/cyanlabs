#!/usr/bin/env bash
# Negative-to-positive svelte-check sequence (TS7 via --tsgo, TS6 API companion).
# Usage: check-diagnostics.sh <log-dir> [--tsgo-experimental-api]. Each log holds the command and
# its exit status. With --tsgo-experimental-api the same cases run as a report-only trial of
# svelte-check's experimental API ("might break without warning"; it cannot be combined with
# --incremental or --tsgo): each case is recorded in <log-dir>/trial.txt as caught or missed and
# the script exits 0. Without it, the gate: --tsgo --incremental through `web:check`.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
logs=$(realpath "$1")
trial=${2:-}
[[ -z $trial || $trial == --tsgo-experimental-api ]] || { echo "unknown option $trial" >&2; exit 2; }
mkdir -p "$logs"
fixture=src/type-error.ts
probe=src/DiagnosticProbe.svelte
renamed=src/DiagnosticRenamed.svelte
badge=src/lib/Badge.svelte
moved=src/lib/BadgeRenamed.svelte
page=src/routes/other/+page.svelte
for file in "$fixture" "$probe" "$renamed" "$badge" "$moved"; do test ! -e "$file"; done
rm -f "$logs/gaps.txt" "$logs/trial.txt"
cp "$page" "$logs/.page.orig"
trap 'rm -f "$fixture" "$probe" "$renamed" "$badge" "$moved"; cp "$logs/.page.orig" "$page"; rm -f "$logs/.page.orig"' EXIT

# The project check is the root Vite Task `web:check` (after `web:sync`), run uncached so every
# step really runs svelte-check on its incremental state.
vp=../../node_modules/.bin/vp
checker=("$vp" run -w --no-cache web:check)
if [[ -n $trial ]]; then
  checker=(pnpm exec svelte-check --tsgo-experimental-api --tsconfig ./tsconfig.json --fail-on-warnings)
  pnpm exec svelte-kit sync
fi

# miss <message>: the gate stops on a missed expectation; the trial records it and goes on.
miss() {
  if [[ -z $trial ]]; then echo "$1" >&2; exit 1; fi
  echo "  MISSED: $1" >> "$logs/trial.txt"
}

# check <log> <fail|pass>: run the project check and require the expected outcome.
check() {
  local status=0
  { echo "\$ ${checker[*]}"; "${checker[@]}" || status=$?; echo "exit $status"; } > "$logs/$1" 2>&1
  [[ -z $trial ]] || echo "$1: expected $2, exit $status" >> "$logs/trial.txt"
  if [[ $2 == fail && $status == 0 ]]; then miss "$1: expected a failing check"; fi
  if [[ $2 == pass && $status != 0 ]]; then miss "$1: expected a passing check"; fi
}

# expect <text> <log>: the expected diagnostic is reported.
expect() {
  grep -qF "$1" "$logs/$2" || miss "$2: missing '$1'"
}

# gap <log>: a case --tsgo should reject but does not (owner-accepted upstream limit). Tripwire:
# fails unless the gate check still passes and the TS6 standard engine (comparison only, not a
# gate checker) still reports it, so an upstream fix or a comparison change is noticed.
gap() {
  if [[ -n $trial ]]; then
    check "$1" fail
    expect "$2" "$1"
    return
  fi
  local gate=0 standard=0
  {
    echo "\$ $vp run -w --no-cache web:check"; "$vp" run -w --no-cache web:check || gate=$?; echo "exit $gate"
    echo '# comparison only, not a gate checker:'
    echo '$ pnpm exec svelte-check --tsconfig ./tsconfig.json --fail-on-warnings'
    pnpm exec svelte-check --tsconfig ./tsconfig.json --fail-on-warnings || standard=$?; echo "exit $standard"
  } > "$logs/$1" 2>&1
  echo "GAP $1: --tsgo check exit $gate, TS6 standard engine exit $standard" | tee -a "$logs/gaps.txt"
  if [[ $gate != 0 || $standard == 0 ]]; then
    echo "$1: known --tsgo gap changed (expected check exit 0, TS6 engine non-zero); update the sequence" >&2
    exit 1
  fi
}

# absent <text> <log>: fail if a stale or unrelated diagnostic is reported.
absent() {
  if grep -qF "$1" "$logs/$2"; then miss "$2: unexpected '$1'"; fi
}

check 01-baseline.log pass

printf '%s\n' 'export const mustFail: number = "intentional diagnostic fixture";' > "$fixture"
check 02-ts-error.log fail
expect 'src/type-error.ts' 02-ts-error.log
expect "Type 'string' is not assignable to type 'number'" 02-ts-error.log
rm "$fixture"

printf '%s\n' '<script lang="ts">const wrong: number = "intentional";</script><p>{wrong}</p>' > "$probe"
check 03-svelte-type-error.log fail
expect 'DiagnosticProbe.svelte' 03-svelte-type-error.log
expect "Type 'string' is not assignable to type 'number'" 03-svelte-type-error.log
absent 'type-error.ts' 03-svelte-type-error.log

printf '%s\n' '<img src="/probe.png" />' > "$probe"
check 04-a11y-warning.log fail
expect 'a11y_missing_attribute' 04-a11y-warning.log

printf '%s\n' '<script>const = broken;</script>' > "$probe"
check 05-compiler-error.log fail
expect 'DiagnosticProbe.svelte' 05-compiler-error.log

# Renamed file: diagnostics follow the new name; nothing stays reported for the old one.
mv "$probe" "$renamed"
check 06-renamed-component.log fail
expect 'DiagnosticRenamed.svelte' 06-renamed-component.log
absent 'DiagnosticProbe.svelte' 06-renamed-component.log

# Deleted file: no stale diagnostic survives in the incremental cache.
rm "$renamed"
check 07-deleted-component.log pass
absent 'Diagnostic' 07-deleted-component.log

# A used component, imported relatively (language-tools#3142): typed props are checked.
printf '%s\n' '<script lang="ts">let { count }: { count: number } = $props();</script>' '<span>{count}</span>' > "$badge"
# Plain shell: the Nix dev shell has no python3.
{
  printf '%s\n' '<script lang="ts">' "  import Badge from '../../lib/Badge.svelte';" '</script>' '' '<Badge count={1} />'
  cat "$logs/.page.orig"
} > "$page"
check 08-component-used.log pass
sed -i 's/count={1}/count="one"/' "$page"
check 09-component-prop-error.log fail
expect "Type 'string' is not assignable to type 'number'" 09-component-prop-error.log
sed -i 's/count="one"/count={1}/' "$page"
# Known gap: the importer still names the old file, but --tsgo resolves the missing
# .svelte import to the ambient *.svelte shim and reports nothing.
mv "$badge" "$moved"
gap 10-component-renamed-importer-gap.log "Cannot find module '../../lib/Badge.svelte'"
sed -i 's#lib/Badge.svelte#lib/BadgeRenamed.svelte#' "$page"
check 11-component-importer-updated.log pass
# Through Kit 3 #lib/* the component's props are checked too (language-tools#3142).
sed -i -e "s#'../../lib/BadgeRenamed.svelte'#'\#lib/BadgeRenamed.svelte'#" -e 's/count={1}/count="one"/' "$page"
grep -qF "#lib/BadgeRenamed.svelte" "$page"
check 12-lib-import-prop-error.log fail
expect "Type 'string' is not assignable to type 'number'" 12-lib-import-prop-error.log
rm "$moved"
cp "$logs/.page.orig" "$page"

check 13-final.log pass
if [[ -n $trial ]]; then
  echo "--tsgo-experimental-api trial (report only, not a gate):"
  cat "$logs/trial.txt"
  echo "missed: $(grep -c MISSED "$logs/trial.txt" || true)"
else
  echo "diagnostic sequence passed; logs in $logs"
fi
