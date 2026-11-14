#!/bin/bash
# Issue #35 probe: sleep/wake of a launchd-supervised `os sync run` on a real Mac (a Tart VM cannot
# show host sleep). NOT RUN by the probe; the owner runs it when convenient.
# Usage, from the probe dir of a checkout, logged in graphically (log.sh records the command and the exit status):
#   evidence/2026-11-desktop/package/log.sh <log file> nix/darwin-sleep-wake.sh
# log.sh captures the output, so the prompt below goes to the terminal.
# It bootstraps a temporary gui-domain LaunchAgent with the module's keys (KeepAlive, ThrottleInterval
# 10, ExitTimeOut 10, Umask 077) from a plist in a fresh /tmp directory, with a disposable root, state,
# HOME (for the bind lock under HOME), log and throwaway token, and no hub (the API URL is a closed
# local port, so the run stays offline). It changes no Home Manager generation, no file in
# ~/Library/LaunchAgents and no dotfile; at the end it boots the agent out and removes the directory.
# Needs: Nix with flakes, a graphical login session (gui/<uid>), bash 3.2 is enough.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
os=$(nix build --no-link --print-out-paths path:.#packages.aarch64-darwin.os)
node=$(grep -o '/nix/store/[^ ]*-nodejs-slim-[^/]*/bin/node' "$os/bin/os" | head -1)
scratch=$(mktemp -d /tmp/os-sleep-wake.XXXXXX)
label=dev.os.sync.sleep-wake-$$
domain=gui/$(id -u)
trap '/bin/launchctl bootout "$domain/$label" 2>/dev/null || true; rm -rf "$scratch"' EXIT
umask 077
head -c 24 /dev/urandom | base64 >"$scratch/token"
mkdir "$scratch/state" "$scratch/home"
"$node" nix/linux-vm-helper.mjs "$os/lib/os/sync-prototype" enroll "$scratch/root"
port=$("$node" -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
cat >"$scratch/settings.json" <<EOF
{"format":"os-sync-settings/provisional-1","root":"$scratch/root","state":"$scratch/state",
 "hub":{"url":"http://127.0.0.1:$port","tokenFile":"$scratch/token"},
 "service":{"systemdUnit":"os-sync-sleep-wake.service","launchdLabel":"$label","launchdPlist":"$scratch/$label.plist"}}
EOF
cat >"$scratch/$label.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array>
    <string>$os/bin/os</string><string>sync</string><string>run</string>
    <string>--config</string><string>$scratch/settings.json</string>
  </array>
  <key>EnvironmentVariables</key><dict><key>HOME</key><string>$scratch/home</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>ProcessType</key><string>Background</string>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ExitTimeOut</key><integer>10</integer>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>$scratch/sync.log</string>
  <key>StandardErrorPath</key><string>$scratch/sync.log</string>
</dict></plist>
EOF
status() { HOME="$scratch/home" "$os/bin/os" sync status --config "$scratch/settings.json"; }
agent() { /bin/launchctl print "$domain/$label" | grep -E '^\t(state|pid|runs|last exit code) ='; }
/bin/launchctl bootstrap "$domain" "$scratch/$label.plist"
sleep 3
echo "== before sleep ($(date -u +%Y-%m-%dT%H:%M:%SZ))"
agent
status
echo 'Sleep now (Apple menu > Sleep, or `pmset sleepnow`), wake the Mac, unlock, then press Enter.' >/dev/tty
read -r </dev/tty
echo "== after wake ($(date -u +%Y-%m-%dT%H:%M:%SZ))"
agent
sleep 2
status
echo "== agent log"
cat "$scratch/sync.log"
echo "== sleep and wake events"
pmset -g log | grep -E ' (Sleep|Wake) ' | tail -4
/bin/launchctl bootout "$domain/$label"
echo 'Expected: same pid and runs across the sleep; lifecycle fresh again (observedAt after the wake)'
echo 'within seconds; pending.outbox still 1 (offline); no new "sync: running" line in the agent log.'
echo 'Nothing runs while the Mac sleeps.'
