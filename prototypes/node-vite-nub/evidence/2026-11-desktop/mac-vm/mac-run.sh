#!/bin/bash
# Issue #35, stage mac-vm. Runs on the Mac host from a `git archive` of <source rev> in
# /tmp/os-nix-desktop-tart/src-<rev>. On the host: only /tmp/os-nix-desktop-*, nix, and the pinned
# Tart driving one throwaway VM (no sudo, launchctl, Home Manager, ~/Library or dotfiles). Everything
# else (Nix install, builds, Home Manager activation, launchd) happens inside the VM.
# Usage: mac-run.sh <source rev>
set -u
S=$1
W=/tmp/os-nix-desktop-tart
P=$W/src-$S/prototypes/node-vite-nub
M=$P/evidence/2026-11-desktop/mac-vm
D=$W/evidence-$S/darwin
L=$P/evidence/2026-11-desktop/package/log.sh
T=$M/tart.sh
V=$M/vssh.sh
VM=os-desktop-probe
IMAGE=ghcr.io/cirruslabs/macos-sonoma-base:latest
NIX_ENV='. /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh'
DRIVER="$NIX_ENV; \$(cat ~/node-path) ~/probe/prototypes/node-vite-nub/nix/darwin-vm.mjs ~/values.json"
mkdir -p $D
cd $W
# After a reboot: re-read the address and wait for sshd.
WAIT_SSH="sleep 30; for _ in \$(seq 60); do $T ip $VM >$W/ip 2>/dev/null && $V true 2>/dev/null && break; sleep 5; done"

$L $D/pins.log "echo source $S; sw_vers; uname -a; nix --version; $T --version; $T list; ls -l ~/.tart/cache/OCIs/ghcr.io/cirruslabs/macos-sonoma-base/"
$L $D/vm-create.log "$T clone $IMAGE $VM && $T set $VM --cpu 8 --memory 16384 && $T get $VM && $T list"
$L $D/vm-run.log "nohup $T run --no-graphics $VM >$W/tart-run.out 2>&1 </dev/null & disown; $T ip --wait 180 $VM | tee $W/ip; $T list | grep $VM"
$L $D/vm-ssh.log "ssh-keygen -q -t ed25519 -N '' -C os-desktop-probe -f $W/key && nix shell github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41#sshpass -c sshpass -p admin ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=$W/known_hosts -o LogLevel=ERROR admin@\$(cat $W/ip) 'mkdir -p -m 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys' < $W/key.pub && $V 'sw_vers; uname -a; id; sudo -n true && echo passwordless sudo; stat -f %Su /dev/console; launchctl print gui/\$(id -u) | sed -n 1,4p; defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser; diskutil info / | grep -E \"Personality|Type .Bundle\"; sysctl -n hw.ncpu hw.memsize'"
$L $D/vm-nix-install.log "$V 'set -e; cd /tmp; curl -sSfL -o nix-install https://releases.nixos.org/nix/nix-2.35.6/install; echo \"6f7bf206efb54cd4941fb274930dbc74fdfc16fcb06757ef261c8d7d69cfd60e  nix-install\" | shasum -a 256 -c; grep -A1 aarch64-darwin nix-install | head -3; sh nix-install --daemon --yes 2>&1 | tail -5; $NIX_ENV; nix --version; printf \"experimental-features = nix-command flakes\\n\" | sudo tee -a /etc/nix/nix.conf; sudo launchctl kickstart -k system/org.nixos.nix-daemon; sleep 3; nix config show | grep -E \"^(sandbox|experimental-features|substituters) \"'"
$L $D/copy-source.log "rsync -a --delete -e 'ssh -i $W/key -o StrictHostKeyChecking=no -o UserKnownHostsFile=$W/known_hosts -o LogLevel=ERROR' $W/src-$S/ admin@\$(cat $W/ip):probe/; $V 'cd probe && find . -type f | wc -l && cat prototypes/node-vite-nub/nix/darwin-vm.nix | shasum -a 256'"
$L $D/build.log "$V '$NIX_ENV; cd probe/prototypes/node-vite-nub && export OS_FLAKE=path:\$PWD && nix build --impure -f evidence/2026-11-desktop/mac-vm/vm-fixtures.nix generations.off generations.on generations.config generations.update generations.retention apiStandIn os osNext --no-link --print-out-paths -L 2>&1 | grep -vE \"Mapping|interpreter directive|Progress\" | tail -40 && nix eval --impure --raw -f evidence/2026-11-desktop/mac-vm/vm-fixtures.nix values > ~/values.json && nix eval --impure --raw -f evidence/2026-11-desktop/mac-vm/vm-fixtures.nix node > ~/node-path && cat ~/values.json; echo; nix eval --raw path:.#packages.aarch64-darwin.os.outPath; echo; nix flake metadata path:. --json | \$(cat ~/node-path) -e \"let s=\\\"\\\";process.stdin.on(\\\"data\\\",d=>s+=d).on(\\\"end\\\",()=>{const n=JSON.parse(s).locks.nodes;console.log(JSON.stringify({nixpkgs:n.nixpkgs.locked.rev,homeManager:n[\\\"home-manager\\\"].locked.rev}))})\"'"
$L $D/main.log "$V '$DRIVER main'"
$L $D/logout.log "$V '$DRIVER logout'"
$L $D/reboot-autologin.log "$V 'sudo shutdown -r now'; $WAIT_SSH; $V 'uptime; $DRIVER boot'"
$L $D/reboot-no-autologin.log "$V 'sudo defaults delete /Library/Preferences/com.apple.loginwindow autoLoginUser; ls -l /etc/kcpassword; sudo shutdown -r now'; $WAIT_SSH; $V 'uptime; $DRIVER prelogin'"
$L $D/reboot-login-again.log "$V 'sudo defaults write /Library/Preferences/com.apple.loginwindow autoLoginUser admin; sudo shutdown -r now'; $WAIT_SSH; $V 'uptime; $DRIVER boot'"
$L $D/secret-scan.log "$V '$DRIVER scan'"
$L $D/vm-delete.log "$T stop $VM; $T delete $VM; $T delete $IMAGE; $T delete ghcr.io/cirruslabs/macos-sonoma-base@sha256:e2ebdfc4d354b336fe00d729c11a8136a019b8046f41cc183a2fe51b85d18f49; $T list; du -sh ~/.tart 2>&1; ls -A ~/.tart/vms ~/.tart/cache/OCIs 2>&1"
echo MAC_RUN_DONE
