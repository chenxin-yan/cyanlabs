#!/usr/bin/env bash
# Issue #35 probe: sleep/wake of a supervised `os sync run` on a real Linux machine (a VM cannot
# suspend meaningfully). NOT RUN by the probe; the owner runs it when convenient.
# Usage, from the probe dir of a checkout (log.sh records the command and the exit status):
#   evidence/2026-11-desktop/package/log.sh <log file> nix/linux-sleep-wake.sh
# log.sh captures the output, so the prompt below goes to the terminal.
# It uses a transient `systemd-run --user` unit with the module's service properties, a disposable
# root, state and HOME (for the bind lock under HOME) under a fresh /tmp directory, a throwaway token and
# no hub (the API URL is a closed local port, so the run stays offline). It changes no Home Manager
# generation, unit file, lingering setting or dotfile, and removes the unit and the scratch directory
# at the end. Needs: a logged-in user session with systemd --user, Nix with flakes, and `systemctl
# suspend` (or the desktop's suspend) permitted for the user.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
os=$(nix build --no-link --print-out-paths path:.#packages.x86_64-linux.os)
node=$(grep -o '/nix/store/[^ ]*-nodejs-slim-[^/]*/bin/node' "$os/bin/os" | head -1)
scratch=$(mktemp -d /tmp/os-sleep-wake.XXXXXX)
unit=os-sync-sleep-wake-$$
trap 'systemctl --user stop "$unit" 2>/dev/null || true; systemctl --user reset-failed "$unit" 2>/dev/null || true; rm -rf "$scratch"' EXIT
umask 077
head -c 24 /dev/urandom | base64 >"$scratch/token"
mkdir "$scratch/state" "$scratch/home"
"$node" nix/linux-vm-helper.mjs "$os/lib/os/sync-prototype" enroll "$scratch/root"
port=$("$node" -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
cat >"$scratch/settings.json" <<EOF
{"format":"os-sync-settings/provisional-1","root":"$scratch/root","state":"$scratch/state",
 "hub":{"url":"http://127.0.0.1:$port","tokenFile":"$scratch/token"},
 "service":{"systemdUnit":"$unit.service","launchdLabel":"dev.os.sync.sleep-wake","launchdPlist":"$scratch/none.plist"}}
EOF
status() { HOME="$scratch/home" "$os/bin/os" sync status --config "$scratch/settings.json"; }
props() { systemctl --user show -p MainPID,NRestarts,ActiveState,ActiveEnterTimestamp "$unit"; }
# Same service properties as homeManagerModules.default.
systemd-run --user --unit="$unit" -p Restart=on-failure -p RestartSec=5 -p SuccessExitStatus=130 \
  -p RestartPreventExitStatus=78 -p KillMode=mixed -p TimeoutStopSec=10 -p StartLimitIntervalSec=300 \
  -p StartLimitBurst=5 -p UMask=0077 -E HOME="$scratch/home" \
  "$os/bin/os" sync run --config "$scratch/settings.json"
sleep 3
echo "== before sleep ($(date -Is))"
props
status
echo 'Suspend now (e.g. systemctl suspend), wake the machine, unlock, then press Enter.' >/dev/tty
read -r </dev/tty
echo "== after wake ($(date -Is))"
props
sleep 2
status
echo "== unit journal"
journalctl --user -u "$unit" --no-pager -o short-iso
systemctl --user stop "$unit"
props
echo 'Expected: same MainPID and NRestarts=0 across the sleep; lifecycle fresh again (observedAt after the'
echo 'wake) within seconds; pending.outbox still 1 (offline); no restart in the journal. Nothing runs while suspended.'
