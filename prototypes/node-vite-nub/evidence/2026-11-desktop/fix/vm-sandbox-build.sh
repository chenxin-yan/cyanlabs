#!/bin/bash
# Issue #35 fix pass (Q48b), run inside the throwaway Tart VM from the probe dir of the copied source.
# Usage: vm-sandbox-build.sh inputs|canary|package|checks|shim|path|relaxed
set -euo pipefail
. /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh
cd "$(dirname "$0")/../../.."
F=path:$PWD
echo "nix.conf: $(grep -E '^sandbox' /etc/nix/nix.conf | tr '\n' ' ')"
echo "effective: sandbox = $(nix config show sandbox), sandbox-fallback = $(nix config show sandbox-fallback)"
case $1 in
inputs)
  # The separate fetch: every input derivation of the package (dependency FOD, Node, pnpm, hooks, source).
  drv=$(nix eval --raw "$F#packages.aarch64-darwin.os.drvPath")
  echo "package derivation: $drv"
  nix-store --query --references "$drv" | grep '\.drv$' | xargs nix-store --realise
  ;;
canary)
  echo "outside the sandbox: $(curl -sS -o /dev/null -w 'HTTP %{http_code}' https://cache.nixos.org/nix-cache-info)"
  OS_FLAKE=$F nix build --impure --no-link -L -f evidence/2026-11-desktop/fix/net-canary.nix --argstr nonce "darwin-$(date +%s)"
  ;;
package)
  nix build --no-link --print-out-paths -L "$F#packages.aarch64-darwin.os"
  nix path-info --json "$(nix eval --raw "$F#packages.aarch64-darwin.os.outPath")" | grep -o '"narHash":"[^"]*"'
  ;;
checks)
  nix build --no-link --print-out-paths -L "$F#checks.aarch64-darwin.os" "$F#checks.aarch64-darwin.os-smoke" \
    "$F#checks.aarch64-darwin.os-closure" "$F#checks.aarch64-darwin.home-manager-fixtures" 2>&1 |
    grep -E 'PASS|FAIL|PACKAGE_SMOKE|rror|^/nix/store'
  ;;
shim)
  OS_FLAKE=$F nix build --impure --no-link -L -f evidence/2026-11-desktop/fix/shim-helper-probe.nix --argstr nonce "darwin-$(date +%s)"
  ;;
path)
  OS_FLAKE=$F nix build --impure --no-link -L -f evidence/2026-11-desktop/fix/package-path-probe.nix --argstr nonce "darwin-$(date +%s)" 2>&1 |
    grep -vE 'interpreter directive|Mapping|Progress'
  ;;
relaxed)
  sudo sed -i '' 's/^sandbox = true$/sandbox = relaxed/' /etc/nix/nix.conf
  sudo launchctl kickstart -k system/org.nixos.nix-daemon
  sleep 3
  echo "now: sandbox = $(nix config show sandbox)"
  nix build --no-link --print-out-paths -L "$F#packages.aarch64-darwin.os"
  ;;
esac
