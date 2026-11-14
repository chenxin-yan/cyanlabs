#!/bin/bash
# Issue #35 fix pass, Mac host: nix commands and plain node processes in /tmp/os-nix-desktop-* only.
# No launchctl, sudo, Home Manager or dotfiles; the sync cases never query launchd (no plist exists).
# Usage: darwin-run.sh <source rev>  (a `git archive` of that rev in /tmp/os-nix-desktop-fix-<rev>)
set -u
S=$1
P=/tmp/os-nix-desktop-fix-$S/prototypes/node-vite-nub
D=/tmp/os-nix-desktop-fix-$S-evidence/darwin
X=/tmp/os-nix-desktop-fix-$S-scratch
L=$P/evidence/2026-11-desktop/package/log.sh
DEV='nix develop path:. -c'
mkdir -p $D $X
cd $P
$L $D/pins.log "echo source $S; sw_vers; uname -a; nix --version; nix config show sandbox; nix eval --raw path:.#packages.aarch64-darwin.os.outPath; echo"
$L $D/package-rebuild.log "nix build --no-link --print-out-paths -L path:.#packages.aarch64-darwin.os 2>&1 | grep -vE 'Mapping|interpreter directive|Progress'; nix build --rebuild --no-link --print-out-paths -L path:.#packages.aarch64-darwin.os 2>&1 | grep -vE 'Mapping|interpreter directive|Progress'; nix path-info --json \$(nix eval --raw path:.#packages.aarch64-darwin.os.outPath) | grep -o '\"narHash\":\"[^\"]*\"'"
$L $D/flake-check.log "nix flake check -L path:. 2>&1 | grep -vE 'Mapping|interpreter directive|Progress|^os>  '"
OUT=$(nix eval --raw path:.#packages.aarch64-darwin.os.outPath)
$L $D/sync-cases-package.log "echo OS_CLI=$OUT/bin/os; OS_CLI=$OUT/bin/os SYNC_CASES_DIR=$X $DEV node apps/cli/test/sync/sync-cases.mjs 2>&1 | grep -v ^warning; echo \"scratch left behind: \$(ls -A $X)\""
$L $D/bind-race-package.log "OS_CLI=$OUT/bin/os SYNC_CASES_DIR=$X $DEV node apps/cli/test/sync/bind-race.mjs 300 2>&1 | grep -v ^warning; echo \"scratch left behind: \$(ls -A $X)\""
# The host has `sandbox = false`: these show what an unsandboxed darwin build can reach.
$L $D/net-canary.log "OS_FLAKE=path:$P nix build --impure --no-link -L -f evidence/2026-11-desktop/fix/net-canary.nix --argstr nonce host-\$(date +%s)"
$L $D/shim-helper-probe.log "OS_FLAKE=path:$P nix build --impure --no-link -L -f evidence/2026-11-desktop/fix/shim-helper-probe.nix --argstr nonce host-\$(date +%s)"
echo MAC_RUN_DONE
