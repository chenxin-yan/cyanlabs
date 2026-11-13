#!/bin/bash
# Issue #35, stage mac-vm, after mac-run.sh on the same VM: the replica's stored root identity across
# reboots. Shows the refusal after the reboot, re-enrolls (test fixture) and reboots twice more.
# Usage: mac-reboot-identity.sh <rev of mac-run.sh> <this rev>  (trees in /tmp/os-nix-desktop-tart/src-<rev>)
set -u
S=$1
R=$2
W=/tmp/os-nix-desktop-tart
P=$W/src-$R/prototypes/node-vite-nub
M=$P/evidence/2026-11-desktop/mac-vm
D=$W/evidence-$S/darwin
L=$P/evidence/2026-11-desktop/package/log.sh
T=$M/tart.sh
V=$M/vssh.sh
VM=os-desktop-probe
DRIVER=". /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh; \$(cat ~/node-path) ~/probe/prototypes/node-vite-nub/nix/darwin-vm.mjs ~/values.json"
WAIT_SSH="sleep 30; for _ in \$(seq 60); do $T ip $VM >$W/ip 2>/dev/null && $V true 2>/dev/null && break; sleep 5; done"
cd $W
$L $D/identity-after-reboot.log "rsync -a --delete -e 'ssh -i $W/key -o StrictHostKeyChecking=no -o UserKnownHostsFile=$W/known_hosts -o LogLevel=ERROR' $W/src-$R/ admin@\$(cat $W/ip):probe/ && $V '$DRIVER identity'"
$L $D/reenroll.log "$V '$DRIVER reenroll'"
$L $D/reboot-reenrolled-1.log "$V 'sudo shutdown -r now'; $WAIT_SSH; $V 'uptime; $DRIVER boot'"
$L $D/reboot-reenrolled-2.log "$V 'sudo shutdown -r now'; $WAIT_SSH; $V 'uptime; $DRIVER boot; stat -f \"%N dev=%d ino=%i\" ~/atlas /nix/store; cat ~/.local/state/os/sync/identity.json'"
echo MAC_IDENTITY_DONE
