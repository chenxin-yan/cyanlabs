#!/usr/bin/env bash
# Which pnpm does a `vp run` task see? Adds a temporary uncached task that prints the first PATH
# entries and the pnpm it would run, runs it with the real HOME and with an empty offline HOME,
# then restores the config. Usage (probe root, inside nix develop): evidence/2026-11-08/gate5/task-path.sh
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
probe=$(mktemp --suffix=.mjs)
cat > "$probe" <<'EOF'
import { existsSync } from 'node:fs';
const path = process.env.PATH.split(':');
console.log('PATH[0..2]:', path.slice(0, 3).join(' | '));
console.log('pnpm:', path.map(dir => `${dir}/pnpm`).find(file => existsSync(file)));
EOF
cp vite.config.ts "$probe.config"
trap 'cp "$probe.config" vite.config.ts; rm -f "$probe" "$probe.config"' EXIT
node -e '
const fs = require("node:fs");
const s = fs.readFileSync("vite.config.ts", "utf8");
fs.writeFileSync("vite.config.ts", s.replace("      '\''side-effect'\'': {", `      '\''path-probe'\'': { command: '\''node ${process.argv[1]}'\'', cache: false },\n      '\''side-effect'\'': {`));
' "$probe"
grep -n "path-probe" vite.config.ts
echo "# host vite-plus pnpm downloads (mtime, dir):"
ls -ld --time-style=full-iso "$HOME"/.local/share/vite-plus/package_manager/pnpm/*/ | awk '{print "#  ", $6, $7, $9}'
echo '$ node_modules/.bin/vp run path-probe'
node_modules/.bin/vp run path-probe
echo "exit $?"
scratch=$(mktemp -d)
echo '$ unshare -rn env HOME=<empty> XDG_DATA_HOME=<empty>/data XDG_CACHE_HOME=<empty>/cache node_modules/.bin/vp run path-probe'
unshare -rn env HOME="$scratch" XDG_DATA_HOME="$scratch/data" XDG_CACHE_HOME="$scratch/cache" node_modules/.bin/vp run path-probe
echo "exit $?"
echo "# files created under the empty HOME: $(find "$scratch" -mindepth 1 | wc -l)"
rm -rf "$scratch"
