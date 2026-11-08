#!/usr/bin/env bash
# Does `vp run` download a package manager, and which pnpm does a task see, with Vite+'s data
# directory isolated through VP_HOME (documented: "VP_HOME also applies at runtime")? Adds a
# temporary uncached task that prints PATH and the first pnpm, runs it online with an empty
# VP_HOME, lists what Vite+ wrote there, then restores the config.
# Usage (probe root, inside nix develop): evidence/2026-11-08/fix/pm-download.sh
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
probe=$(mktemp --suffix=.mjs)
cat > "$probe" <<'JS'
import { existsSync } from 'node:fs';
const path = process.env.PATH.split(':');
console.log('PATH[0..3]:', path.slice(0, 4).join(' | '));
console.log('first pnpm:', path.map(dir => `${dir}/pnpm`).find(file => existsSync(file)));
console.log('VP_HOME:', process.env.VP_HOME);
JS
cp vite.config.ts "$probe.config"
trap 'cp "$probe.config" vite.config.ts; rm -f "$probe" "$probe.config"' EXIT
node -e '
const fs = require("node:fs");
const s = fs.readFileSync("vite.config.ts", "utf8");
const t = s.replace(/^(\s*)tasks: \{\n/m, (m, i) => `${m}${i}  "path-probe": { command: "node ${process.argv[1]}", cache: false },\n`);
if (t === s) process.exit(3);
fs.writeFileSync("vite.config.ts", t);
' "$probe" || { echo 'could not add the probe task'; exit 1; }
echo "# host data dir pnpm downloads before:"; ls -1 "$HOME/.local/share/vite-plus/package_manager/pnpm"
for mode in host isolated; do
  scratch=$(mktemp -d)
  if [[ $mode == host ]]; then
    echo '$ node_modules/.bin/vp run path-probe'
    node_modules/.bin/vp run path-probe; echo "exit $?"
  else
    echo '$ VP_HOME=<empty dir> node_modules/.bin/vp run path-probe   (network on)'
    VP_HOME="$scratch" node_modules/.bin/vp run path-probe; echo "exit $?"
    echo "# files Vite+ wrote under VP_HOME: $(find "$scratch" -mindepth 1 | wc -l)"; find "$scratch" -mindepth 1 -maxdepth 3
  fi
  rm -rf "$scratch"
done
echo "# host data dir pnpm downloads after:"; ls -1 "$HOME/.local/share/vite-plus/package_manager/pnpm"
# Settings tried with an empty VP_HOME (network on). The installer variables are documented as
# saved installation choices, and devEngines onFail values as "accepted but not yet differentiated".
cp package.json "$probe.package"
trap 'cp "$probe.config" vite.config.ts; cp "$probe.package" package.json; rm -f "$probe" "$probe.config" "$probe.package"' EXIT
for setting in VP_PNPM_MANAGER=no VP_PM_MANAGER=no devEngines-onFail-error; do
  scratch=$(mktemp -d)
  if [[ $setting == devEngines-* ]]; then
    node -e '
const fs = require("node:fs");
const p = JSON.parse(fs.readFileSync("package.json", "utf8"));
delete p.packageManager;
p.devEngines = { packageManager: { name: "pnpm", version: "12.9.0", onFail: "error" } };
fs.writeFileSync("package.json", JSON.stringify(p, null, 2) + "\n");'
    echo '# temporary package.json: packageManager replaced by devEngines.packageManager {pnpm 12.9.0, onFail: "error"}'
    echo '$ VP_HOME=<empty dir> node_modules/.bin/vp run path-probe'
    VP_HOME="$scratch" node_modules/.bin/vp run path-probe; echo "exit $?"
    cp "$probe.package" package.json
  else
    echo "\$ VP_HOME=<empty dir> $setting node_modules/.bin/vp run path-probe"
    env VP_HOME="$scratch" "$setting" node_modules/.bin/vp run path-probe; echo "exit $?"
  fi
  echo "# package managers Vite+ downloaded under VP_HOME: $(ls "$scratch/package_manager/pnpm" 2>/dev/null | grep -v lock | tr '\n' ' ')"
  rm -rf "$scratch"
done
