#!/bin/bash
# Issue #35 final pass, Mac host: nix commands and plain node processes in /tmp/os-nix-desktop-* only.
# No launchctl, sudo, Home Manager or dotfiles; the sync cases never query launchd (no plist exists).
# Every log's `exit` line is the tested command's status (test last, or `s=$?; ...; exit $s`).
# Usage: darwin-run.sh <source rev>  (a `git archive` of that rev in /tmp/os-nix-desktop-final-<rev>)
set -u
S=$1
P=/tmp/os-nix-desktop-final-$S/prototypes/node-vite-nub
D=/tmp/os-nix-desktop-final-$S-evidence/darwin
X=/tmp/os-nix-desktop-final-$S-scratch
L=$P/evidence/2026-11-desktop/package/log.sh
DEV='nix develop path:. -c'
NOISE="grep -vE 'Mapping|interpreter directive|Progress'"
mkdir -p $D $X
cd $P
$L $D/pins.log "echo source $S; sw_vers; uname -a; nix --version; nix config show sandbox; nix eval --raw path:.#packages.aarch64-darwin.os.outPath"
$L $D/package-rebuild.log "nix build --no-link --print-out-paths -L path:.#packages.aarch64-darwin.os 2>&1 | $NOISE && nix path-info --json \$(nix eval --raw path:.#packages.aarch64-darwin.os.outPath) | grep -o '\"narHash\":\"[^\"]*\"' && nix build --rebuild --no-link --print-out-paths -L path:.#packages.aarch64-darwin.os 2>&1 | $NOISE"
# `nix flake check` reuses cached check results; this runs every darwin check again.
$L $D/checks-rebuild.log "nix build --rebuild --no-link --print-out-paths -L path:.#checks.aarch64-darwin.os path:.#checks.aarch64-darwin.os-smoke path:.#checks.aarch64-darwin.os-closure path:.#checks.aarch64-darwin.home-manager-fixtures 2>&1 | grep -E 'PASS|FAIL|PACKAGE_SMOKE|rror|^/nix/store'"
$L $D/flake-check.log "nix flake check -L path:. 2>&1 | grep -vE 'Mapping|interpreter directive|Progress|^os>  '"
OUT=$(nix eval --raw path:.#packages.aarch64-darwin.os.outPath)
$L $D/sync-cases-package.log "echo OS_CLI=$OUT/bin/os; OS_CLI=$OUT/bin/os SYNC_CASES_DIR=$X $DEV node apps/cli/test/sync/sync-cases.mjs 2>&1 | grep -v ^warning; s=\$?; echo \"scratch left behind: \$(ls -A $X)\"; exit \$s"
$L $D/bind-race-package.log "OS_CLI=$OUT/bin/os SYNC_CASES_DIR=$X $DEV node apps/cli/test/sync/bind-race.mjs 300 2>&1 | grep -v ^warning; s=\$?; echo \"scratch left behind: \$(ls -A $X)\"; exit \$s"
echo MAC_RUN_DONE
