#!/bin/bash
# Issue #35 fix pass: what the probe left on the Mac host (run there with /bin/bash -s).
echo "== left in /tmp:"; ls -d /tmp/os-nix-desktop-* /tmp/os-sleep-wake.* 2>&1
echo "== Tart and probe state:"; ls -d ~/.tart ~/Library/Caches/org.cirruslabs.tart ~/Library/HTTPStorages/org.cirruslabs.tart* ~/.local/state/os ~/.config/os ~/Library/LaunchAgents/dev.os.sync.plist 2>&1
pgrep -x tart || echo "no tart process"
pgrep -fl "sync run" || echo "no sync run process"
true
