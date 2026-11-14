#!/bin/bash
# Issue #35 final pass: one throwaway Tart VM on the Mac host. Runs on the host from a `git archive` of
# <source rev> in /tmp/os-nix-desktop-final-tart/src-<rev>. On the host: only /tmp/os-nix-desktop-*,
# nix and the pinned Tart (no sudo, launchctl, Home Manager or dotfiles). Everything else happens in
# the VM. Every log's `exit` line is the tested command's status.
# Usage: mac-run.sh <source rev> <phase>
#   vm         create and start the VM from macos-sonoma-base:latest, install Nix 2.35.6
#   build      copy the source in; package, Home Manager generations and fixtures (vm-steps.sh build)
#   lifecycle  nix/darwin-vm.mjs, every phase: main; stopProbe red (Q49 mutant) then green; logout;
#              reboot with auto-login (boot), identity, reenroll; reboot without auto-login (prelogin);
#              reboot with auto-login again (boot); scan
#   extra      sync cases and bind race against the package; the Home Manager restart-window repro
#   reset      after a failed lifecycle attempt (vm-steps.sh reset); copies the source in again
#   cleanup    stop and delete the VM and the image; remove ~/.tart and Tart's ~/Library caches
set -u
S=$1
PHASE=$2
W=/tmp/os-nix-desktop-final-tart
P=$W/src-$S/prototypes/node-vite-nub
D=$W/evidence/darwin-tart
L=$P/evidence/2026-11-desktop/package/log.sh
T=$P/evidence/2026-11-desktop/mac-vm/tart.sh
# vssh.sh of the mac-vm stage with this pass's scratch directory.
V="ssh -i $W/key -o StrictHostKeyChecking=no -o UserKnownHostsFile=$W/known_hosts -o LogLevel=ERROR -o ConnectTimeout=10 -o ServerAliveInterval=15 admin@\$(cat $W/ip)"
VM=os-desktop-final
IMAGE=ghcr.io/cirruslabs/macos-sonoma-base:latest
NIX_ENV='. /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh'
STEPS='bash ~/probe/prototypes/node-vite-nub/evidence/2026-11-desktop/final/vm-steps.sh'
DRIVER="$NIX_ENV; \$(cat ~/node-path) ~/probe/prototypes/node-vite-nub/nix/darwin-vm.mjs"
# After a reboot: re-read the address and wait for sshd.
WAIT_SSH="sleep 30; for _ in \$(seq 60); do $T ip $VM >$W/ip 2>/dev/null && $V true 2>/dev/null && break; sleep 5; done"
mkdir -p $D
cd $W

case $PHASE in
vm)
  $L $D/pins.log "echo source $S; sw_vers; uname -a; nix --version; $T --version; $T list"
  $L $D/vm-create.log "$T clone $IMAGE $VM && $T set $VM --cpu 8 --memory 16384 && $T get $VM && $T list"
  $L $D/vm-run.log "nohup $T run --no-graphics $VM >$W/tart-run.out 2>&1 </dev/null & disown; $T ip --wait 180 $VM | tee $W/ip; $T list | grep $VM"
  $L $D/vm-ssh.log "ssh-keygen -q -t ed25519 -N '' -C $VM -f $W/key && nix shell github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41#sshpass -c sshpass -p admin ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=$W/known_hosts -o LogLevel=ERROR admin@\$(cat $W/ip) 'mkdir -p -m 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys' < $W/key.pub && $V 'sw_vers; uname -a; id; sudo -n true && echo passwordless sudo; stat -f %Su /dev/console; launchctl print gui/\$(id -u) | sed -n 1,4p; defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser; diskutil info / | grep -E \"Personality|Type .Bundle\"; sysctl -n hw.ncpu hw.memsize'"
  $L $D/vm-nix-install.log "$V 'set -e; cd /tmp; curl -sSfL -o nix-install https://releases.nixos.org/nix/nix-2.35.6/install; echo \"6f7bf206efb54cd4941fb274930dbc74fdfc16fcb06757ef261c8d7d69cfd60e  nix-install\" | shasum -a 256 -c; sh nix-install --daemon --yes 2>&1 | tail -5; $NIX_ENV; printf \"experimental-features = nix-command flakes\\n\" | sudo tee -a /etc/nix/nix.conf; sudo launchctl kickstart -k system/org.nixos.nix-daemon; sleep 3; nix config show | grep -E \"^(sandbox|experimental-features|substituters) \"; nix --version'"
  ;;
build)
  $L $D/copy-source.log "rsync -a --delete -e 'ssh -i $W/key -o StrictHostKeyChecking=no -o UserKnownHostsFile=$W/known_hosts -o LogLevel=ERROR' $W/src-$S/ admin@\$(cat $W/ip):probe/ && $V 'cd probe && find . -type f | wc -l'"
  $L $D/build.log "$V '$STEPS build'"
  ;;
lifecycle)
  $L $D/main.log "$V '$DRIVER ~/values.json main'"
  $L $D/red-build.log "$V '$STEPS red-build'"
  $L $D/red-stop-probe.log "$V '$DRIVER ~/values-red.json stopProbe'"
  $L $D/stop-probe.log "$V '$DRIVER ~/values.json stopProbe'"
  $L $D/logout.log "$V '$DRIVER ~/values.json logout'"
  $L $D/reboot-autologin.log "$V 'sudo shutdown -r now'; $WAIT_SSH; $V 'uptime; $DRIVER ~/values.json boot'"
  $L $D/identity-after-reboot.log "$V '$DRIVER ~/values.json identity'"
  $L $D/reenroll.log "$V '$DRIVER ~/values.json reenroll'"
  $L $D/reboot-no-autologin.log "$V 'sudo defaults delete /Library/Preferences/com.apple.loginwindow autoLoginUser; sudo shutdown -r now'; $WAIT_SSH; $V 'uptime; $DRIVER ~/values.json prelogin'"
  $L $D/reboot-login-again.log "$V 'sudo defaults write /Library/Preferences/com.apple.loginwindow autoLoginUser admin; sudo shutdown -r now'; $WAIT_SSH; $V 'uptime; $DRIVER ~/values.json boot'"
  $L $D/secret-scan.log "$V '$DRIVER ~/values.json scan'"
  ;;
extra)
  $L $D/sync-cases-package.log "$V '$STEPS cases'"
  $L $D/bind-race-package.log "$V '$STEPS race'"
  $L $D/hm-repro.log "$V '$STEPS hm-repro'"
  ;;
reset)
  $L $D/reset.log "rsync -a --delete -e 'ssh -i $W/key -o StrictHostKeyChecking=no -o UserKnownHostsFile=$W/known_hosts -o LogLevel=ERROR' $W/src-$S/ admin@\$(cat $W/ip):probe/ && $V '$STEPS reset'"
  ;;
cleanup)
  # The last command shows what is left; it fails if any Tart folder or process remains.
  $L $D/vm-delete.log "$T stop $VM; $T delete $VM; $T delete $IMAGE; echo '== tart list'; $T list; rm -rf ~/.tart ~/Library/Caches/org.cirruslabs.tart ~/Library/HTTPStorages/org.cirruslabs.tart*; echo '== Tart folders and processes left:'; ! ls -d ~/.tart ~/Library/Caches/org.cirruslabs.tart ~/Library/HTTPStorages/org.cirruslabs.tart* 2>/dev/null && ! pgrep -x tart && echo none"
  ;;
esac
echo MAC_RUN_$PHASE DONE
