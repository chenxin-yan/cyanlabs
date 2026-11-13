#!/usr/bin/env bash
# Runs on the Linux host from the probe dir of a committed tree; writes evidence/2026-11-desktop/mac-vm/linux/.
# Regression for the Linux side of the `sync up/down` change (10d8d05): the package checks, the
# process-level cases with the real prototype hub, the NixOS VM lifecycle test and static checks.
set -u
L=evidence/2026-11-desktop/package/log.sh
D=evidence/2026-11-desktop/mac-vm/linux
mkdir -p $D
REV=$(git rev-parse HEAD)
F="git+file://$(git rev-parse --show-toplevel)?rev=$REV&dir=prototypes/node-vite-nub"
$L $D/checks.log "git rev-parse HEAD; nix build --no-link --print-out-paths -L '$F#checks.x86_64-linux.os' '$F#checks.x86_64-linux.os-smoke' '$F#checks.x86_64-linux.os-closure' 2>&1 | grep -vE 'auto-patchelf|Mapping|interpreter directive|^os>  '"
$L $D/green-package.log "set -o pipefail; OUT=\$(nix build --no-link --print-out-paths '$F#packages.x86_64-linux.os'); echo \"OS_CLI=\$OUT/bin/os\"; OS_CLI=\$OUT/bin/os nix develop path:. -c apps/cli/test/sync/with-sync-hub.sh node apps/cli/test/sync/sync-cases.mjs --hub 2>&1 | grep -v ^warning"
$L $D/vm.log "nix build --no-link --print-out-paths -L '$F#checks.x86_64-linux.linux-vm' 2>&1 | grep -E 'OS-SYNC-VM|subtest|!!!|Error|AssertionError|vm-test-run-os-sync-linux-lifecycle\$|^/nix/store'"
$L $D/static.log "set -o pipefail; git rev-parse HEAD; nix develop path:. -c sh -c 'set -e; echo == tsc; node_modules/.bin/tsc --noEmit -p tsconfig.json; echo == vp lint, changed files; node_modules/.bin/vp lint apps/cli/src nix/darwin-vm.mjs; echo == vp fmt --check, changed files; node_modules/.bin/vp fmt --check apps/cli/src nix/darwin-vm.mjs; echo == cli runtime test; cd apps/cli; ../../node_modules/.bin/vp test run --project runtime' 2>&1 | grep -v ^warning"
echo LINUX_RUN_DONE
