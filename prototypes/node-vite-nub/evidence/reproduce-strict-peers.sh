#!/usr/bin/env bash
set -euo pipefail
probe=$(mktemp -d -t vite-plus-strict-peers.XXXXXX)
printf 'Disposable reproduction: %s\n' "$probe"
cd "$probe"
node --version
pnpm --version
cat > package.json <<'JSON'
{
  "name": "vite-plus-strict-peers-repro",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@12.3.4",
  "devDependencies": {
    "vite-plus": "1.0.0-rc.0",
    "vite": "npm:@voidzero-dev/vite-plus-core@1.0.0-rc.0",
    "vitest": "5.0.1"
  }
}
JSON
cat > pnpm-workspace.yaml <<'YAML'
strictPeerDependencies: true
overrides:
  'vite@*': npm:@voidzero-dev/vite-plus-core@1.0.0-rc.0
  'vitest@*': 5.0.1
YAML
set +e
pnpm install --ignore-scripts > install.log 2>&1
install_status=$?
pnpm peers check > peers.log 2>&1
peers_status=$?
set -e
printf 'Fresh install exit: %s\nPeer check exit: %s\n' "$install_status" "$peers_status"
grep -A15 'ERR_PNPM_PEER_DEP_ISSUES' install.log
grep -A12 'unmet peer vite' peers.log
test "$install_status" -eq 1
test "$peers_status" -eq 1
grep -q 'Installed: 1.0.0-rc.0' install.log
echo 'REPRODUCED: strict installation and explicit peer check reject the required core alias'
