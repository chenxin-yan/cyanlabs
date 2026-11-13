#!/bin/bash
# Runs on the Mac host: nix eval/build in /tmp/os-nix-desktop-* only. No launchctl, sudo, Home
# Manager activation or dotfiles; the fixture generations are built, never activated.
# Usage: darwin-run.sh <source rev>  (the tree is a `git archive` of that rev in /tmp/os-nix-desktop-hm-<rev>)
set -u
S=$1
P=/tmp/os-nix-desktop-hm-$S/prototypes/node-vite-nub
D=/tmp/os-nix-desktop-hm-$S-evidence/darwin
L=$P/evidence/2026-11-desktop/package/log.sh
mkdir -p $D
cd $P
E="OS_FLAKE=path:$P nix eval --impure -f evidence/2026-11-desktop/hm-linux/eval-fixtures.nix"
$L $D/pins.log "echo source $S; sw_vers; uname -a; nix --version; nix config show sandbox; nix flake metadata path:. --json | /usr/bin/python3 -c 'import json,sys; n=json.load(sys.stdin)[\"locks\"][\"nodes\"]; print(json.dumps({k: n[k][\"locked\"] for k in (\"nixpkgs\", \"home-manager\")}, indent=1))'; nix eval --raw path:.#packages.aarch64-darwin.os.outPath; echo"
$L $D/eval.log "nix eval --raw path:.#checks.aarch64-darwin.home-manager-fixtures.drvPath; echo; nix eval --raw path:.#checks.aarch64-darwin.home-manager-fixtures.expectations; echo; for f in secret-path secret-store-string; do echo \"== refused \$f\"; OS_SYSTEM=aarch64-darwin $E --raw refused.\$f.activationPackage.drvPath 2>&1 | grep -E 'must not' && echo refused || { echo NOT REFUSED; exit 1; }; done"
$L $D/fixtures.log "nix build --no-link --print-out-paths --rebuild -L path:.#checks.aarch64-darwin.home-manager-fixtures 2>&1 || nix build --no-link --print-out-paths -L path:.#checks.aarch64-darwin.home-manager-fixtures 2>&1"
$L $D/secret-scan.log "nix/home-manager-secret-scan.sh path:$P aarch64-darwin; echo \"scratch left: \$(ls -d /tmp/os-nix-desktop-fixture 2>&1)\""
echo MAC_RUN_DONE
