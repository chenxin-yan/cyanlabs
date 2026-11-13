#!/usr/bin/env bash
# Runs on the Linux host from the probe dir of a committed tree; writes evidence/2026-11-desktop/sync-run/linux/.
set -u
L=evidence/2026-11-desktop/package/log.sh
D=evidence/2026-11-desktop/sync-run/linux
REV=$(git rev-parse HEAD)
F="git+file://$(git rev-parse --show-toplevel)?rev=$REV&dir=prototypes/node-vite-nub"
CASES='node apps/cli/test/sync/sync-cases.mjs'
HUB='apps/cli/test/sync/with-sync-hub.sh'
mutant() { # <log> <sed expression> <cases args...>
  local log=$1 expr=$2; shift 2
  $L $D/$log "set -o pipefail; git rev-parse HEAD; sed -i '$expr' apps/cli/src/sync.ts; git diff | grep '^[-+] '; nix develop path:. -c $* 2>&1 | grep -v ^warning | grep -vE '^    at '; s=\$?; git checkout -- apps/cli/src/sync.ts; git diff --stat; exit \$s"
}
$L $D/pins.log "git rev-parse HEAD; uname -srm; nix --version; nix develop path:. -c sh -c 'node --version; pnpm --version' 2>&1 | grep -v ^warning; podman --version; nix flake metadata path:. --json | nix develop path:. -c node -e 'let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>console.log(JSON.stringify(JSON.parse(s).locks.nodes.nixpkgs.locked)))' 2>&1 | grep -v ^warning; nix eval --raw '$F#packages.x86_64-linux.os.outPath'; echo"
$L $D/red-before-stage.log "set -o pipefail; OLD=\$(nix build --no-link --print-out-paths 'git+file://$(git rev-parse --show-toplevel)?rev=a5e561c2289991481a726b6b7875623c5fa00ef4&dir=prototypes/node-vite-nub#os'); echo \"package before this stage (a5e561c): \$OLD\"; OS_CLI=\$OLD/bin/os nix develop path:. -c $CASES 2>&1 | grep -v ^warning | grep -vE '^    at '"
mutant red-mutant-lock.log 's/PRAGMA locking_mode=EXCLUSIVE; BEGIN IMMEDIATE/BEGIN/' $CASES
mutant red-mutant-overlap.log 's/^  refuseOverlap(root);/  \/\/ refuseOverlap(root);/' $CASES
mutant red-mutant-release-gate.log 's/^        snapshot.release.compatible \&\&$/        \/\/ snapshot.release.compatible \&\&/' $HUB $CASES --hub
$L $D/green-source.log "set -o pipefail; git rev-parse HEAD; git status --short; nix develop path:. -c $HUB $CASES --hub 2>&1 | grep -v ^warning"
$L $D/checks.log "nix build --no-link --print-out-paths -L '$F#checks.x86_64-linux.os' '$F#checks.x86_64-linux.os-smoke' '$F#checks.x86_64-linux.os-closure' 2>&1 | grep -vE 'auto-patchelf|Mapping|interpreter directive|^os>  '; OUT=\$(nix eval --raw '$F#packages.x86_64-linux.os.outPath'); echo \"package: \$OUT\"; find \$OUT/lib/os/sync-prototype \$OUT/share/os/skills/stack-probe/commands -type f | sed \"s|\$OUT|\\\$out|\" | sort; echo '--- vendored files in the package'; cd \$OUT/lib/os/sync-prototype && sha256sum *; echo '--- the bundle does not inline the prototype (count of pending-outcome)'; grep -c pending-outcome \$OUT/lib/os/bin/stack-probe.js || true"
$L $D/green-package.log "set -o pipefail; OUT=\$(nix build --no-link --print-out-paths '$F#packages.x86_64-linux.os'); echo \"OS_CLI=\$OUT/bin/os\"; OS_CLI=\$OUT/bin/os nix develop path:. -c $HUB $CASES --hub 2>&1 | grep -v ^warning"
$L $D/hub-container-gone.log "podman container exists os-sync-commit-prototype && echo present || echo 'os-sync-commit-prototype: absent'; podman ps -a --filter label=os.sync-safety=throwaway"
echo LINUX_RUN_DONE
