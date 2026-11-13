#!/bin/bash
# Issue #35, stage mac-vm: run on the Mac host after mac-run.sh. Stops and deletes the throwaway VM
# and the pulled image, and shows that Tart has nothing left. /tmp/os-nix-desktop-* is removed after
# the logs are copied off the host.
# Usage: mac-cleanup.sh <source rev>
set -u
S=$1
W=/tmp/os-nix-desktop-tart
P=$W/src-$S/prototypes/node-vite-nub
T=$P/evidence/2026-11-desktop/mac-vm/tart.sh
VM=os-desktop-probe
cd $W
$P/evidence/2026-11-desktop/package/log.sh $W/evidence-$S/darwin/vm-delete.log "$T stop $VM; $T delete $VM; $T delete ghcr.io/cirruslabs/macos-sonoma-base:latest; $T delete ghcr.io/cirruslabs/macos-sonoma-base@sha256:e2ebdfc4d354b336fe00d729c11a8136a019b8046f41cc183a2fe51b85d18f49; echo '== tart list'; $T list; echo '== ~/.tart'; find ~/.tart -maxdepth 4; du -sh ~/.tart"
