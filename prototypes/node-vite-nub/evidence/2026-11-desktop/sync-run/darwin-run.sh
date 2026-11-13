#!/bin/bash
# Runs on the Mac host: nix commands and plain node processes in /tmp/os-nix-desktop-* only.
# No launchctl, sudo, Home Manager or dotfiles; the cases never query launchd (no plist exists).
set -u
S=$1
P=/tmp/os-nix-desktop-sync-$S/prototypes/node-vite-nub
D=/tmp/os-nix-desktop-sync-$S-evidence/darwin
X=/tmp/os-nix-desktop-sync-$S-scratch
L=$P/evidence/2026-11-desktop/package/log.sh
mkdir -p $D $X
cd $P
$L $D/pins.log "echo source $S; sw_vers; uname -a; nix --version; nix develop path:. -c node --version 2>&1 | grep -v ^warning; nix eval --raw path:.#packages.aarch64-darwin.os.outPath; echo"
$L $D/checks.log "nix build --no-link --print-out-paths -L path:.#checks.aarch64-darwin.os path:.#checks.aarch64-darwin.os-smoke path:.#checks.aarch64-darwin.os-closure 2>&1 | grep -vE 'Mapping|interpreter directive|Progress'; OUT=\$(nix eval --raw path:.#packages.aarch64-darwin.os.outPath); find \$OUT/lib/os/sync-prototype \$OUT/share/os/skills/stack-probe/commands/sync -type f | sed \"s|\$OUT|\\\$out|\" | sort; cd \$OUT/lib/os/sync-prototype && shasum -a 256 *"
OUT=$(nix eval --raw path:.#packages.aarch64-darwin.os.outPath)
$L $D/green-package.log "set -o pipefail; echo OS_CLI=$OUT/bin/os; OS_CLI=$OUT/bin/os SYNC_CASES_DIR=$X nix develop path:. -c node apps/cli/test/sync/sync-cases.mjs 2>&1 | grep -v ^warning; echo \"scratch left behind: \$(ls -A $X)\""
echo MAC_RUN_DONE
