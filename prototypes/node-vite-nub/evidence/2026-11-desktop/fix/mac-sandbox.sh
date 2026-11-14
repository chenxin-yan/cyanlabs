#!/bin/bash
# Issue #35 fix pass (Q48b): build packages.aarch64-darwin.os and the darwin checks with the Nix
# sandbox enabled, inside a throwaway Tart VM, after a separate fetch of every input. Runs on the Mac
# host from a `git archive` of <source rev> in /tmp/os-nix-desktop-tart/src-<rev>. On the host: only
# /tmp/os-nix-desktop-*, nix and the pinned Tart (no sudo, launchctl, Home Manager or dotfiles).
# Usage: mac-sandbox.sh <source rev> <phase>
#   vm       create and start the VM, install Nix with `sandbox = true` and `sandbox-fallback = false`
#   build    copy the source in, separate input fetch, network canary, package, checks and the
#            pnpm shim helper probe
#            (vm-sandbox-build.sh in the VM)
#   relaxed  only if the sandboxed package build fails: `sandbox = relaxed`, package build once more
#   cleanup  stop and delete the VM and the image, then remove Tart's own folders (~/.tart and its
#            ~/Library caches, absent before this run); /tmp is removed after the logs are copied off
set -u
S=$1
PHASE=$2
W=/tmp/os-nix-desktop-tart
P=$W/src-$S/prototypes/node-vite-nub
M=$P/evidence/2026-11-desktop/mac-vm
D=$W/evidence/darwin
L=$P/evidence/2026-11-desktop/package/log.sh
T=$M/tart.sh
V=$M/vssh.sh
VM=os-desktop-sandbox
IMAGE=ghcr.io/cirruslabs/macos-sonoma-base@sha256:e2ebdfc4d354b336fe00d729c11a8136a019b8046f41cc183a2fe51b85d18f49
NIX_ENV='. /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh'
mkdir -p $D
cd $W

case $PHASE in
vm)
  $L $D/pins.log "echo source $S; sw_vers; uname -a; nix --version; $T --version; $T list"
  $L $D/vm-create.log "$T clone $IMAGE $VM && $T set $VM --cpu 8 --memory 16384 && $T get $VM && $T list"
  $L $D/vm-run.log "nohup $T run --no-graphics $VM >$W/tart-run.out 2>&1 </dev/null & disown; $T ip --wait 180 $VM | tee $W/ip; $T list | grep $VM"
  $L $D/vm-ssh.log "ssh-keygen -q -t ed25519 -N '' -C os-desktop-sandbox -f $W/key && nix shell github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41#sshpass -c sshpass -p admin ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=$W/known_hosts -o LogLevel=ERROR admin@\$(cat $W/ip) 'mkdir -p -m 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys' < $W/key.pub && $V 'sw_vers; uname -a; id; sudo -n true && echo passwordless sudo; sysctl -n hw.ncpu hw.memsize'"
  # sandbox-fallback = false: a build that cannot be sandboxed fails instead of running unsandboxed.
  $L $D/vm-nix-install.log "$V 'set -e; cd /tmp; curl -sSfL -o nix-install https://releases.nixos.org/nix/nix-2.35.6/install; echo \"6f7bf206efb54cd4941fb274930dbc74fdfc16fcb06757ef261c8d7d69cfd60e  nix-install\" | shasum -a 256 -c; sh nix-install --daemon --yes 2>&1 | tail -5; $NIX_ENV; nix --version; printf \"experimental-features = nix-command flakes\\nsandbox = true\\nsandbox-fallback = false\\n\" | sudo tee -a /etc/nix/nix.conf; sudo launchctl kickstart -k system/org.nixos.nix-daemon; sleep 3; cat /etc/nix/nix.conf; nix config show | grep -E \"^(sandbox|sandbox-fallback|sandbox-paths|experimental-features|substituters) \"'"
  ;;
build)
  $L $D/copy-source.log "rsync -a --delete -e 'ssh -i $W/key -o StrictHostKeyChecking=no -o UserKnownHostsFile=$W/known_hosts -o LogLevel=ERROR' $W/src-$S/ admin@\$(cat $W/ip):probe/; $V 'cd probe && find . -type f | wc -l'"
  for step in inputs canary package checks shim; do
    $L $D/$step.log "$V 'bash ~/probe/prototypes/node-vite-nub/evidence/2026-11-desktop/fix/vm-sandbox-build.sh $step'"
  done
  ;;
relaxed)
  $L $D/package-relaxed.log "$V 'bash ~/probe/prototypes/node-vite-nub/evidence/2026-11-desktop/fix/vm-sandbox-build.sh relaxed'"
  ;;
cleanup)
  $L $D/vm-delete.log "$T stop $VM; $T delete $VM; $T delete $IMAGE; echo '== tart list'; $T list; rm -rf ~/.tart ~/Library/Caches/org.cirruslabs.tart ~/Library/HTTPStorages/org.cirruslabs.tart*; echo '== Tart folders left:'; ls -d ~/.tart ~/Library/Caches/org.cirruslabs.tart ~/Library/HTTPStorages/org.cirruslabs.tart* 2>&1; pgrep -x tart || echo 'no tart process'"
  ;;
esac
echo MAC_SANDBOX_$PHASE DONE
