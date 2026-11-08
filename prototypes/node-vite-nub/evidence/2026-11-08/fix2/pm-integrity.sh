#!/usr/bin/env bash
# Q37 (a): `packageManager` pinned in corepack's integrity form `pnpm@<version>+sha512.<hex>`, the
# hex being the registry `dist.integrity` (base64 sha512 of the tarball) re-encoded. Checks:
#   1. package.json carries the pin derived from the registry integrity of pnpm 12.9.0, which
#      equals the lockfile's resolution and the sha512 of the downloaded tarball;
#   2. the Nix pnpm accepts it under `pmOnFail: error` (frozen and plain install, lockfile untouched);
#   3. a mismatched version (12.8.0 with its own hash) fails;
#   4. `vp run` provisions 12.9.0 into an empty VP_HOME and a task sees that binary first on PATH
#      (also with the host data dir).
# Observation only (not asserted): what the Nix pnpm and `vp run` do with a wrong hash.
# Restores package.json and vite.config.ts. Usage (probe root, inside nix develop):
# evidence/2026-11-08/fix2/pm-integrity.sh
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
fail=0
check() { if "$@"; then echo "ok: $*"; else echo "FAILED: $*"; fail=1; fi; }
registry() { curl -fsS "https://registry.npmjs.org/pnpm/$1" | node -e 'console.log(JSON.parse(require("node:fs").readFileSync(0, "utf8")).dist.integrity)'; }
to_hex() { node -e 'console.log(Buffer.from(process.argv[1].replace(/^sha512-/, ""), "base64").toString("hex"))' "$1"; }
manifest_pin() { node -p 'require("./package.json").packageManager'; }
set_pin() { node -e 'const fs = require("node:fs"); const p = JSON.parse(fs.readFileSync("package.json", "utf8")); p.packageManager = process.argv[1]; fs.writeFileSync("package.json", JSON.stringify(p, null, 2) + "\n");' "$1"; }
run() { echo "\$ $*"; "$@"; local status=$?; echo "exit $status"; return $status; }

echo '## 1. pin derived from the registry'
integrity=$(registry 12.9.0)
lock_integrity=$(grep -A1 '^  pnpm@12.9.0:$' pnpm-lock.yaml | sed -n 's/.*integrity: \(sha512-[^}]*\)}.*/\1/p')
hex=$(to_hex "$integrity")
tarball_sha512=$(curl -fsS https://registry.npmjs.org/pnpm/-/pnpm-12.9.0.tgz | sha512sum | cut -d' ' -f1)
echo "registry dist.integrity: $integrity"
echo "lockfile pnpm@12.9.0:    $lock_integrity"
echo "hex:                     $hex"
echo "tarball sha512sum:       $tarball_sha512"
echo "package.json:            $(manifest_pin)"
check test "$integrity" = "$lock_integrity"
check test "$hex" = "$tarball_sha512"
check test "$(manifest_pin)" = "pnpm@12.9.0+sha512.$hex"

echo '## 2. the Nix pnpm accepts the pin (pmOnFail: error)'
run grep '^pmOnFail' pnpm-workspace.yaml
run command -v pnpm
check test "$(pnpm --version)" = 12.9.0
lock_before=$(sha256sum pnpm-lock.yaml)
run pnpm install --frozen-lockfile --ignore-scripts || fail=1
run pnpm install --ignore-scripts || fail=1
check test "$(sha256sum pnpm-lock.yaml)" = "$lock_before"

cp package.json package.json.pm-integrity
cp vite.config.ts vite.config.ts.pm-integrity
probe=$(mktemp --suffix=.mjs)
trap 'mv package.json.pm-integrity package.json; mv vite.config.ts.pm-integrity vite.config.ts; rm -f "$probe"' EXIT

echo '## 3. a mismatched version fails'
mismatch="pnpm@12.8.0+sha512.$(to_hex "$(registry 12.8.0)")"
set_pin "$mismatch"
echo "# temporary packageManager: $mismatch"
if run pnpm install --frozen-lockfile --ignore-scripts; then echo 'FAILED: mismatched pin accepted'; fail=1; else echo 'ok: mismatched pin rejected'; fi
cp package.json.pm-integrity package.json

echo '## 4. vp run provisions 12.9.0 and puts it first on task PATH'
cat > "$probe" <<'JS'
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
const first = process.env.PATH.split(':').map(dir => `${dir}/pnpm`).find(file => existsSync(file));
console.log(`task first pnpm: ${first}`);
console.log(`task first pnpm realpath: ${realpathSync(first)}`);
console.log(`task first pnpm --version: ${execFileSync(first, ['--version'], { encoding: 'utf8' }).trim()}`);
JS
node -e '
const fs = require("node:fs");
const s = fs.readFileSync("vite.config.ts", "utf8");
const t = s.replace(/^(\s*)tasks: \{\n/m, (m, i) => `${m}${i}  "pm-which": { command: "node ${process.argv[1]}", cache: false },\n`);
if (t === s) process.exit(3);
fs.writeFileSync("vite.config.ts", t);' "$probe" || { echo 'could not add the probe task'; exit 1; }
echo "# temporary uncached root task pm-which: node <probe.mjs> (prints the first pnpm on PATH)"
data=${XDG_DATA_HOME:-$HOME/.local/share}/vite-plus
out=$(run node_modules/.bin/vp run pm-which 2>&1); echo "$out"
check grep -q "task first pnpm: $data/package_manager/pnpm/12.9.0/" <<< "$out"
check grep -q 'task first pnpm --version: 12.9.0$' <<< "$out"
scratch=$(mktemp -d)
out=$(VP_HOME=$scratch run node_modules/.bin/vp run pm-which 2>&1); echo "# VP_HOME=<empty dir $scratch>"; echo "$out"
check grep -q "task first pnpm: $scratch/package_manager/pnpm/12.9.0/" <<< "$out"
check grep -q 'task first pnpm --version: 12.9.0$' <<< "$out"
echo "# provisioned under VP_HOME: $(ls "$scratch/package_manager/pnpm" | tr '\n' ' ')"
rm -rf "$scratch"

echo '## observation: a wrong hash for the right version (not asserted)'
set_pin "pnpm@12.9.0+sha512.$(printf '0%.0s' {1..128})"
echo "# temporary packageManager: $(manifest_pin)"
run pnpm install --frozen-lockfile --ignore-scripts
scratch=$(mktemp -d)
echo "# VP_HOME=<empty dir>"
VP_HOME=$scratch run node_modules/.bin/vp run pm-which
echo "# provisioned under VP_HOME: $(ls "$scratch/package_manager/pnpm" 2>/dev/null | tr '\n' ' ')"
rm -rf "$scratch"

[[ $fail == 0 ]] && echo PM_INTEGRITY_CHECKS_PASSED
exit $fail
