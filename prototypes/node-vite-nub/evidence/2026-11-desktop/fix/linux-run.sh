#!/usr/bin/env bash
# Issue #35 fix pass, Linux host, from the probe dir of a committed tree; writes evidence/2026-11-desktop/fix/linux/.
# Lifecycle runs only inside the throwaway NixOS test VM. Usage: [ONLY="<log> ..."] linux-run.sh red|green
#   red    the pre-fix package (9d9a032) against the new tests, and mutants of this tree
#   green  the final commit: package rebuild, sync cases with the real prototype hub, bind race, VM
#          test, flake check, fixtures secret scan, static checks, upstream searches
set -u
L=evidence/2026-11-desktop/package/log.sh
D=evidence/2026-11-desktop/fix/linux
mkdir -p $D
REV=$(git rev-parse HEAD)
TOP=$(git rev-parse --show-toplevel)
F="git+file://$TOP?rev=$REV&dir=prototypes/node-vite-nub"
PRE="git+file://$TOP?rev=9d9a03212f93eaf2f8b5eec56a91224d72291dc9&dir=prototypes/node-vite-nub"
CASES='node apps/cli/test/sync/sync-cases.mjs'
RACE='node apps/cli/test/sync/bind-race.mjs'
HUB='apps/cli/test/sync/with-sync-hub.sh'
DEV='nix develop path:. -c'
VM_LINES="grep -E 'OS-SYNC-VM|subtest|!!!|Error|AssertionError|vm-test-run-os-sync-linux-lifecycle\$|^/nix/store'"
# ONLY limits a run to the named logs (a rerun of single steps).
run() { local log=$1; shift; [ -z "${ONLY:-}" ] || [[ " $ONLY " == *" $log "* ]] || return 0; $L $D/$log "$@"; }
mutant() { # <log> <file> <sed expression without single quotes> <command...>: applies the mutation, runs, restores the file
  local log=$1 file=$2 expr=$3; shift 3
  run $log "git rev-parse HEAD; sed -i '$expr' $file; git diff -U0 -- $file | grep '^[-+] '; $*; s=\$?; git checkout -- $file; git status --short -- . ':(exclude)evidence'; exit \$s"
}
case $1 in
red)
  run red-bind-race-prefix.log "OLD=\$(nix build --no-link --print-out-paths '$PRE#packages.x86_64-linux.os'); echo \"pre-fix package (9d9a032): \$OLD\"; OS_CLI=\$OLD/bin/os $DEV $RACE 25 2>&1 | grep -v ^warning | grep -vE '^sync: |^    at '"
  run red-sync-cases-prefix.log "OLD=\$(nix build --no-link --print-out-paths '$PRE#packages.x86_64-linux.os'); OS_CLI=\$OLD/bin/os $DEV $CASES 2>&1 | grep -v ^warning | grep -vE '^    at '"
  mutant red-mutant-recorded-path.log apps/cli/src/sync.ts 's/if (!sameAs(recorded, bound.root) || !sameAs(rootStat, bound.root)) {/if (!sameAs(rootStat, bound.root)) {/' "$DEV $CASES 2>&1 | grep -v ^warning | grep -vE '^    at '"
  mutant red-mutant-marker-state-id.log apps/cli/src/sync.ts 's/if (marker \&\& marker.stateId !== bound.stateId)/if (false)/' "$DEV $CASES 2>&1 | grep -v ^warning | grep -vE '^    at '"
  mutant red-mutant-device.log apps/cli/src/sync.ts 's/!!stat \&\& String(stat.dev) === id.dev \&\& String(stat.ino) === id.ino/!!stat \&\& String(stat.ino) === id.ino/' "$DEV $CASES 2>&1 | grep -v ^warning | grep -vE '^    at '"
  mutant red-mutant-status-no-systemctl.log apps/cli/src/sync.ts 's/return { status: result.status, stdout: result.stdout ?? .., stderr: result.stderr || result.error?.message || .. };/return result as unknown as { status: number; stdout: string; stderr: string };/' "$DEV $CASES 2>&1 | grep -v ^warning | grep -vE '^    at '"
  mutant red-vm-no-restart-prevent.log nix/home-manager.nix '/RestartPreventExitStatus = 78;/d' "nix build --no-link -L path:.#checks.x86_64-linux.linux-vm 2>&1 | $VM_LINES"
  mutant red-vm-up-no-reset-failed.log apps/cli/src/sync.ts "s/const reset = systemctl(.reset-failed., unit);/const reset = { status: 0, stderr: String() };/" "nix build --no-link -L path:.#checks.x86_64-linux.linux-vm 2>&1 | $VM_LINES"
  ;;
green)
  run pins.log "git rev-parse HEAD; uname -srm; nix --version; nix config show sandbox; echo dev shell: \$($DEV node --version | tail -1), pnpm \$($DEV pnpm --version | tail -1); OS_FLAKE='$F' nix eval --impure --json -f evidence/2026-11-desktop/fix/pnpm-node.nix; echo; P=\$(OS_FLAKE='$F' nix eval --impure --raw -f evidence/2026-11-desktop/fix/pnpm-node.nix pnpm); echo pnpm references:; nix-store -q --references \$P; OUT=\$(nix build --no-link --print-out-paths '$F#packages.x86_64-linux.os'); echo package \$OUT runs on: \$(grep -o 'nodejs[^/]*' \$OUT/bin/os | sort -u)"
  run package-rebuild.log "nix build --no-link --print-out-paths -L '$F#packages.x86_64-linux.os' 2>&1 | grep -vE 'auto-patchelf|Mapping|interpreter directive|^os>  '; nix build --rebuild --no-link --print-out-paths -L '$F#packages.x86_64-linux.os' 2>&1 | grep -vE 'auto-patchelf|Mapping|interpreter directive|^os>  '; OUT=\$(nix eval --raw '$F#packages.x86_64-linux.os.outPath'); nix path-info --json \$OUT | grep -o '\"narHash\":\"[^\"]*\"'"
  run sync-cases-package.log "OUT=\$(nix build --no-link --print-out-paths '$F#packages.x86_64-linux.os'); echo \"OS_CLI=\$OUT/bin/os\"; OS_CLI=\$OUT/bin/os $DEV $HUB $CASES --hub 2>&1 | grep -v ^warning"
  run bind-race-package.log "OUT=\$(nix build --no-link --print-out-paths '$F#packages.x86_64-linux.os'); OS_CLI=\$OUT/bin/os $DEV $RACE 300 2>&1 | grep -v ^warning"
  run vm.log "nix build --rebuild --no-link --print-out-paths -L '$F#checks.x86_64-linux.linux-vm' 2>&1 | $VM_LINES"
  run fixtures.log "nix build --rebuild --no-link --print-out-paths -L '$F#checks.x86_64-linux.home-manager-fixtures' 2>&1 | grep -E 'PASS|FAIL|^/nix/store'"
  run flake-check.log "nix flake check -L --all-systems '$F' 2>&1 | grep -vE 'auto-patchelf|Mapping|interpreter directive|^os>  |^vm-test-run|^os-smoke>|^os-closure>'"
  run secret-scan.log "nix/home-manager-secret-scan.sh '$F' x86_64-linux"
  run net-canary.log "OS_FLAKE='$F' nix build --impure --no-link -L -f evidence/2026-11-desktop/fix/net-canary.nix --argstr nonce linux-\$(date +%s)"
  run shim-helper-probe.log "OS_FLAKE='$F' nix build --impure --no-link -L -f evidence/2026-11-desktop/fix/shim-helper-probe.nix --argstr nonce linux-\$(date +%s)"
  run undici-abort.log "$DEV node evidence/2026-11-desktop/fix/undici-abort.mjs 2>&1 | grep -v ^warning"
  run static.log "git rev-parse HEAD; $DEV sh -c 'set -e; echo == tsc; node_modules/.bin/tsc --noEmit -p tsconfig.json; echo == vp lint; node_modules/.bin/vp lint apps/cli/src apps/cli/test nix/darwin-vm.mjs; echo == vp fmt --check; node_modules/.bin/vp fmt --check apps/cli/src apps/cli/test nix/darwin-vm.mjs; echo == cli runtime test; cd apps/cli; ../../node_modules/.bin/vp test run --project runtime' 2>&1 | grep -v ^warning"
  run upstream-search.log "evidence/2026-11-desktop/fix/upstream-search.sh"
  run hub-container-gone.log "podman container exists os-sync-commit-prototype && echo present || echo 'os-sync-commit-prototype: absent'; podman ps -a --filter label=os.sync-safety=throwaway"
  ;;
esac
echo LINUX_RUN_$1 DONE
