#!/usr/bin/env bash
# Red runs for the item-5 coverage checks: apply one temporary edit, run the check that must catch
# it, restore. Usage (probe root, inside nix develop): evidence/2026-11-08/fix/item5/red.sh <name> [<log-dir>]
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../../.."
export PATH="$PWD/node_modules/.bin:$PATH"
name=$1
out=${2:-evidence/2026-11-08/fix/item5}
mkdir -p "$out"
vp=node_modules/.bin/vp
case $name in
  vpx-no-paths) file=apps/api/test/runner/resolve/tsconfig.json; edit="the fixture tsconfig loses its paths alias"
    run=(bash -c 'cd apps/api && vp test run --project runner -t "vpx resolves"') ;;
  tooling-type-error) file=tooling/format-lint.test.ts; edit="a type error in tooling/format-lint.test.ts"
    run=("$vp" run --no-cache typecheck) ;;
  tooling-type-error-head-tsconfig) file=tooling/format-lint.test.ts; edit="control: the same type error, checked with the becc42d tsconfig.json plus only the new resolve-fixture exclude (tooling not included); exit 0 = not caught"
    run=(bash -c 'git show becc42d:prototypes/node-vite-nub/tsconfig.json | node -e "const t = JSON.parse(require(\"node:fs\").readFileSync(0, \"utf8\")); t.exclude.push(\"apps/api/test/runner/resolve\"); console.log(JSON.stringify(t))" > tsconfig.head.json && tsc --noEmit -p tsconfig.head.json; status=$?; rm -f tsconfig.head.json; exit $status') ;;
  skill-arg) file=apps/cli/src/cli.ts; edit="the set argument is named amount instead of value"
    run=("$vp" run @probe/cli#test:artifact) ;;
  build-acquires) file=apps/cli/src/cli.ts; edit="loading the CLI module acquires the resource"
    run=("$vp" run @probe/cli#test:artifact) ;;
  *) echo "unknown red run $name" >&2; exit 2 ;;
esac
cp "$file" "$out/.red.orig"
trap 'cp "$out/.red.orig" "$file"; rm -f "$out/.red.orig"' EXIT
case $name in
  vpx-no-paths) sed -i '/"paths"/d' "$file" ;;
  tooling-type-error*) printf '%s\n' "export const mustFail: number = 'tooling type error';" >> "$file" ;;
  skill-arg) sed -i "s/c.args({ name: 'value'/c.args({ name: 'amount'/; s/args.value/args.amount/" "$file" ;;
  build-acquires) sed -i "s/^class Resource /mark('acquired');\nclass Resource /" "$file" ;;
esac
{
  echo "# temporary edit: $edit"
  diff "$out/.red.orig" "$file"
  echo "\$ ${run[*]}"
  "${run[@]}" 2>&1
  echo "exit $?"
} > "$out/red-$name.log" 2>&1
tail -1 "$out/red-$name.log"
