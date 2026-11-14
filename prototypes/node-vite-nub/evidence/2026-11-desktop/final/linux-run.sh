#!/usr/bin/env bash
# Issue #35 final pass, Linux host, from the probe dir of a committed tree; writes evidence/2026-11-desktop/final/linux/.
# Lifecycle runs only inside the throwaway NixOS test VM. Every log's `exit` line is the tested
# command's status: the test is the last command, or `s=$?; ...; exit $s`.
# Usage: [ONLY="<log> ..."] [REV=<code rev>] linux-run.sh red|green|cleanup|drv <rev>...
#   red    a mutant of this tree without the explicit `sync run` exit (Q49) against the VM test
#   green  the code commit: pins, package rebuild, sync cases with the real prototype hub, bind race,
#          VM test, every other check rebuilt, flake check, static checks, Crust's update check (Q50)
#   drv    the derivations at the given revs and at HEAD are identical
#   cleanup  remove the writer's scratch on both hosts and show what the probe left (Mac host over ssh)
set -u
L=evidence/2026-11-desktop/package/log.sh
D=evidence/2026-11-desktop/final/linux
mkdir -p $D
# REV: the code commit under test (default HEAD; an evidence-only commit on top has the same derivations).
REV=${REV:-$(git rev-parse HEAD)}
TOP=$(git rev-parse --show-toplevel)
F="git+file://$TOP?rev=$REV&dir=prototypes/node-vite-nub"
CASES='node apps/cli/test/sync/sync-cases.mjs'
RACE='node apps/cli/test/sync/bind-race.mjs'
HUB='apps/cli/test/sync/with-sync-hub.sh'
DEV='nix develop path:. -c'
VM_LINES="grep -E 'OS-SYNC-VM|subtest|!!!|Error|AssertionError|vm-test-run-os-sync-linux-lifecycle\$|^/nix/store'"
BUILD_NOISE="grep -vE 'auto-patchelf|Mapping|interpreter directive|^os>  '"
# ONLY limits a run to the named logs (a rerun of single steps).
run() { local log=$1; shift; [ -z "${ONLY:-}" ] || [[ " $ONLY " == *" $log "* ]] || return 0; $L $D/$log "$@"; }
mutant() { # <log> <file> <sed expression without single quotes> <command...>: applies the mutation, runs, restores the file
  local log=$1 file=$2 expr=$3; shift 3
  run $log "git rev-parse HEAD; sed -i '$expr' $file; git diff -U0 -- $file | grep '^[-+] '; $*; s=\$?; git checkout -- $file; git status --short -- . ':(exclude)evidence'; exit \$s"
}
case $1 in
red)
  mutant red-vm-no-explicit-exit.log apps/cli/src/cli.ts '/if (syncRun) process.stderr.write/d' "nix build --no-link -L path:.#checks.x86_64-linux.linux-vm 2>&1 | $VM_LINES"
  ;;
green)
  run pins.log "git rev-parse HEAD; uname -srm; nix --version; nix config show sandbox; echo dev shell: \$($DEV node --version | tail -1), pnpm \$($DEV pnpm --version | tail -1); nix build --no-link --print-out-paths '$F#packages.x86_64-linux.os'"
  # NAR hash of the first build, then --rebuild (fails unless the rebuilt output is bit-identical) as the last command.
  run package-rebuild.log "nix build --no-link --print-out-paths -L '$F#packages.x86_64-linux.os' 2>&1 | $BUILD_NOISE && nix path-info --json \$(nix eval --raw '$F#packages.x86_64-linux.os.outPath') | grep -o '\"narHash\":\"[^\"]*\"' && nix build --rebuild --no-link --print-out-paths -L '$F#packages.x86_64-linux.os' 2>&1 | $BUILD_NOISE"
  run sync-cases-package.log "OUT=\$(nix build --no-link --print-out-paths '$F#packages.x86_64-linux.os') && echo \"OS_CLI=\$OUT/bin/os\" && OS_CLI=\$OUT/bin/os $DEV $HUB $CASES --hub 2>&1 | grep -v ^warning"
  run bind-race-package.log "OUT=\$(nix build --no-link --print-out-paths '$F#packages.x86_64-linux.os') && OS_CLI=\$OUT/bin/os $DEV $RACE 300 2>&1 | grep -v ^warning"
  run vm.log "nix build --rebuild --no-link --print-out-paths -L '$F#checks.x86_64-linux.linux-vm' 2>&1 | $VM_LINES"
  # `nix flake check` reuses cached check results; this runs every Linux check except the VM (vm.log) again.
  run checks-rebuild.log "nix build --rebuild --no-link --print-out-paths -L '$F#checks.x86_64-linux.os' '$F#checks.x86_64-linux.os-smoke' '$F#checks.x86_64-linux.os-closure' '$F#checks.x86_64-linux.home-manager-fixtures' 2>&1 | grep -E 'PASS|FAIL|PACKAGE_SMOKE|rror|^/nix/store'"
  run flake-check.log "nix flake check -L --all-systems '$F' 2>&1 | grep -vE 'auto-patchelf|Mapping|interpreter directive|^os>  |^vm-test-run|^os-smoke>|^os-closure>'"
  run static.log "git rev-parse HEAD && $DEV sh -c 'set -e; echo == tsc; node_modules/.bin/tsc --noEmit -p tsconfig.json; echo == vp lint; node_modules/.bin/vp lint apps/cli/src apps/cli/test nix/darwin-vm.mjs; echo == vp fmt --check; node_modules/.bin/vp fmt --check apps/cli/src apps/cli/test nix/darwin-vm.mjs; echo == cli runtime test; cd apps/cli; ../../node_modules/.bin/vp test run --project runtime' 2>&1 | grep -v ^warning"
  # Q50: the locked Crust build tool's update notifier.
  run crust-update-check.log "evidence/2026-11-desktop/final/crust-update-check.sh"
  run upstream-search.log "evidence/2026-11-desktop/fix/upstream-search.sh"
  run hub-container-gone.log "podman container exists os-sync-commit-prototype && echo present || echo 'os-sync-commit-prototype: absent'; podman ps -a --filter label=os.sync-safety=throwaway"
  ;;
drv)
  shift
  run same-drv.log "for rev in $* \$(git rev-parse HEAD); do echo == \$rev; for a in packages.x86_64-linux.os packages.aarch64-darwin.os checks.x86_64-linux.linux-vm checks.x86_64-linux.home-manager-fixtures checks.aarch64-darwin.home-manager-fixtures checks.x86_64-linux.os-smoke; do echo \"\$a \$(nix eval --raw \"git+file://$TOP?rev=\$rev&dir=prototypes/node-vite-nub#\$a.drvPath\")\"; done; done > /tmp/os-nix-desktop-drv.txt; cat /tmp/os-nix-desktop-drv.txt; n=\$(grep -c '^== ' /tmp/os-nix-desktop-drv.txt); u=\$(grep -v '^== ' /tmp/os-nix-desktop-drv.txt | sort -u | wc -l); rm /tmp/os-nix-desktop-drv.txt; echo \"\$n revisions, \$u distinct attribute lines\"; [ \$u -eq 6 ] && echo 'derivations identical'"
  ;;
cleanup)
  # The writer's scratch on this host, then what the probe left here.
  run host-cleanup.log "rm -rf /tmp/os-35-fix /tmp/os-nix-desktop-*; ls -d /tmp/os-35-fix /tmp/os-nix-desktop-* ~/.local/state/os ~/.config/os 2>&1; systemctl --user list-units --all --no-legend 'os-sync*' | grep . && exit 1; echo 'no os-sync user unit'; podman ps -a --filter label=os.sync-safety=throwaway --format '{{.Names}}' | grep . && exit 1; echo 'no probe container'; ! ls -d /tmp/os-35-fix /tmp/os-nix-desktop-* ~/.local/state/os ~/.config/os >/dev/null 2>&1"
  run mac-host-cleanup.log "ssh macbook /bin/bash -s < evidence/2026-11-desktop/final/mac-host-cleanup.sh"
  ;;
esac
echo LINUX_RUN_$1 DONE
