#!/bin/bash
# Runs on the Mac host; nix commands and scratch dirs under /tmp only.
set -u
S=296f704
P=/tmp/os-nix-desktop-$S/prototypes/node-vite-nub
E=/tmp/os-nix-desktop-$S-evidence
L=$E/log.sh
D=$E/darwin
cd $P
$L $D/pins.log "sw_vers; uname -a; nix --version; nix config show sandbox; nix config show trusted-users; whoami; nix flake metadata path:. --json | /usr/bin/python3 -c 'import json,sys; m=json.load(sys.stdin); print(json.dumps(m[\"locks\"][\"nodes\"][\"nixpkgs\"][\"locked\"], indent=1))'; nix eval --json path:.#packages.aarch64-darwin.os --apply 'p: { inherit (p) name version; nativeBuildInputs = p.nativeBuildInputs; pnpmDepsHash = p.pnpmDeps.outputHash; fetcherVersion = p.pnpmDeps.fetcherVersion; pnpmWorkspaces = p.pnpmWorkspaces; }'; echo; shasum -a 256 pnpm-lock.yaml pnpm-workspace.yaml package.json apps/cli/package.json"
$L $D/sandbox-option.log "nix config show sandbox; nix build --option sandbox true --rebuild --no-link path:.#packages.aarch64-darwin.os 2>&1 | grep -iE 'sandbox|trusted|warning' ; nix config show sandbox"
$L $D/build-clean-2-rebuild.log "set -o pipefail; nix build --rebuild --keep-failed --no-link --print-out-paths -L path:.#packages.aarch64-darwin.os 2>&1 | grep -vE 'Mapping|interpreter directive|Progress'; OUT=\$(nix eval --raw path:.#packages.aarch64-darwin.os.outPath); ls -d \$OUT.check 2>/dev/null || echo 'no .check output kept: the rebuild matched the first build'; nix path-info --json-format 1 --json \$OUT | /usr/bin/python3 -c 'import json,sys; print([v[\"narHash\"] for v in json.load(sys.stdin).values()])'"
$L $D/checks.log "nix build --no-link --print-out-paths -L path:.#checks.aarch64-darwin.os path:.#checks.aarch64-darwin.os-smoke path:.#checks.aarch64-darwin.os-closure"
OUT=$(nix eval --raw path:.#packages.aarch64-darwin.os.outPath)
$L $D/smoke-outside.log "set -e; d=\$(mktemp -d /tmp/os-nix-desktop-smoke.XXXXXX); cp tooling/package-smoke.sh \$d/; cd \$d; echo \"cwd \$PWD: \$(ls -A)\"; echo \"bash: \$(/bin/bash --version | head -1)\"; env -i PATH=/usr/bin:/bin /bin/bash ./package-smoke.sh $OUT; cd /; rm -rf \$d"
$L $D/app.log "set -e; d=\$(mktemp -d /tmp/os-nix-desktop-app.XXXXXX); cd \$d; nix eval --json path:$P#apps.aarch64-darwin.os; nix run path:$P#os -- --help; echo \"cwd after: \$(ls -A)\"; cd /; rm -rf \$d"
$L $D/closure.log "nix path-info -rSh $OUT; echo '--- direct references'; nix-store -q --references $OUT; echo '--- files'; find $OUT -exec stat -f '%HT %N %z' {} \\; | sed 's|$OUT|\$out|'; echo '--- wrapper'; cat $OUT/bin/os; echo '--- build-tool names in the closure (expected none)'; nix path-info -r $OUT | grep -E 'pnpm|crust|vite|rolldown|oxc|node_modules|-source\$' || echo none"
$L $D/build-tree.log "set -o pipefail; nix build --impure --no-link --print-out-paths -f $E/inspect-build-tree.nix --argstr flake path:$P --argstr system aarch64-darwin -L 2>&1 | grep -vE 'Mapping|interpreter directive|Progress|Downloading'"
$L $D/hashes.log "cd $OUT && find . -type f | LC_ALL=C sort | xargs shasum -a 256"
$L $D/devshell.log "nix eval --raw path:.#devShells.aarch64-darwin.default.drvPath; echo; nix build --no-link --print-out-paths path:.#devShells.aarch64-darwin.default 2>&1 | tail -20"
echo MAC_RUN_DONE
