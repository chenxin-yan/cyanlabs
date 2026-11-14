#!/bin/bash
# Issue #35 final pass: run on the Mac host with `/bin/bash -s` after every log is copied off.
# Removes this pass's /tmp scratch, logs `tart list`, removes the Tart folders that `tart list` itself
# creates, then shows what the probe left; exits 1 if anything remains.
rm -rf /tmp/os-nix-desktop-*
echo "== tart list (pinned Tart):"
NIXPKGS_ALLOW_UNFREE=1 nix run --impure github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41#tart -- list
echo "== Tart folders after tart list:"
ls -d ~/.tart ~/Library/Caches/org.cirruslabs.tart ~/Library/HTTPStorages/org.cirruslabs.tart* 2>&1
rm -rf ~/.tart ~/Library/Caches/org.cirruslabs.tart ~/Library/HTTPStorages/org.cirruslabs.tart*
echo "== left by the probe:"
left=0
for path in /tmp/os-nix-desktop-* /tmp/os-sleep-wake.* ~/.tart ~/Library/Caches/org.cirruslabs.tart \
  ~/Library/HTTPStorages/org.cirruslabs.tart* ~/.local/state/os ~/.config/os ~/Library/LaunchAgents/dev.os.sync.plist \
  ~/Library/Logs/os; do
  [ -e "$path" ] && { echo "left: $path"; left=1; }
done
pgrep -lx tart && left=1 || echo "no tart process"
pgrep -fl "sync run" && left=1 || echo "no sync run process"
[ $left = 0 ] && echo "nothing left"
exit $left
