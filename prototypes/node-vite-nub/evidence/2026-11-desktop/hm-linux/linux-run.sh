#!/usr/bin/env bash
# Runs on the Linux host from the probe dir of a committed tree; writes evidence/2026-11-desktop/hm-linux/linux/.
# Lifecycle runs only inside the throwaway NixOS test VM (checks.x86_64-linux.linux-vm).
set -u
L=evidence/2026-11-desktop/package/log.sh
D=evidence/2026-11-desktop/hm-linux/linux
mkdir -p $D
REV=$(git rev-parse HEAD)
F="git+file://$(git rev-parse --show-toplevel)?rev=$REV&dir=prototypes/node-vite-nub"
G="(builtins.getFlake \"$F\")"
E="OS_FLAKE='$F' nix eval --impure -f evidence/2026-11-desktop/hm-linux/eval-fixtures.nix"
mutant() { # <log> <file> <sed expression> <command...>
  local log=$1 file=$2 expr=$3; shift 3
  $L $D/$log "set -o pipefail; git rev-parse HEAD; sed -i '$expr' $file; git diff | grep '^[-+] '; $*; s=\$?; git checkout -- $file; git status --short -- . ':(exclude)evidence'; exit \$s"
}
$L $D/pins.log "git rev-parse HEAD; uname -srm; nix --version; nix flake metadata '$F' --json | nix develop path:. -c node -e 'let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>{const n=JSON.parse(s).locks.nodes; console.log(JSON.stringify({nixpkgs:n.nixpkgs.locked, homeManager:n[\"home-manager\"].locked, homeManagerInputs:n[\"home-manager\"].inputs}, null, 1))})' 2>&1 | grep -v ^warning; nix eval --impure --json --expr 'let p = $G.inputs.nixpkgs.legacyPackages.x86_64-linux; in { systemd = p.systemd.version; podman = p.podman.version; kernel = p.linuxPackages.kernel.version; node = p.nodejs-slim_26.version; homeManagerRelease = (builtins.fromJSON (builtins.readFile ($G.inputs.home-manager.outPath + \"/release.json\"))).release; os = \"\${$G.packages.x86_64-linux.os}\"; }'; echo; nix flake show '$F' 2>&1 | grep -v '^evaluating' | sed 's/\x1b\[[0-9;]*m//g'"
$L $D/fixtures.log "set -o pipefail; nix build --no-link --print-out-paths --rebuild -L '$F#checks.x86_64-linux.home-manager-fixtures' 2>&1 || nix build --no-link --print-out-paths -L '$F#checks.x86_64-linux.home-manager-fixtures' 2>&1"
$L $D/darwin-eval.log "set -o pipefail; nix eval --raw '$F#checks.aarch64-darwin.home-manager-fixtures.drvPath'; echo; nix eval --raw '$F#checks.aarch64-darwin.home-manager-fixtures.expectations'; echo; OS_SYSTEM=aarch64-darwin $E --json --apply 'f: let c = f.fixtures.sync-enabled.config; in { agents = builtins.mapAttrs (_: a: { inherit (a) domain enable; config = removeAttrs a.config ([ \"_module\" ] ++ builtins.filter (n: a.config.\${n} == null) (builtins.attrNames a.config)); }) c.launchd.agents; settings = c.programs.os.settings; systemdUnits = builtins.attrNames c.systemd.user.services; cliOnlyAgents = builtins.attrNames f.fixtures.cli-only.config.launchd.agents; }'"
$L $D/refused.log "for s in x86_64-linux aarch64-darwin; do for f in secret-path secret-store-string; do echo \"== \$s \$f\"; OS_SYSTEM=\$s $E --raw refused.\$f.activationPackage.drvPath 2>&1 | grep -E 'must not' && echo refused || { echo NOT REFUSED; exit 1; }; done; done"
mutant red-fixtures-no-refusal.log nix/home-manager.nix 's/if storeReferences != \[ \] then/if false then/' "nix build --no-link -L path:.#checks.x86_64-linux.home-manager-fixtures 2>&1 | grep -vE '^(building|copying|these|  /nix)' | tail -15"
$L $D/secret-scan.log "nix/home-manager-secret-scan.sh '$F' x86_64-linux"
$L $D/vm.log "nix build --no-link --print-out-paths -L '$F#checks.x86_64-linux.linux-vm' 2>&1"
mutant red-vm-no-success-exit-status.log nix/home-manager.nix '/SuccessExitStatus = 130;/d' "nix build --no-link -L path:.#checks.x86_64-linux.linux-vm 2>&1 | grep -E 'OS-SYNC-VM|subtest|!!!|Error|AssertionError'"
mutant red-vm-no-restart-sec.log nix/home-manager.nix '/RestartSec = 5;/d' "nix build --no-link -L path:.#checks.x86_64-linux.linux-vm 2>&1 | grep -E 'OS-SYNC-VM|subtest|!!!|Error|AssertionError'"
mutant red-vm-no-start-limit.log nix/home-manager.nix '/StartLimitIntervalSec = 300;/d; /StartLimitBurst = 5;/d' "nix build --no-link -L path:.#checks.x86_64-linux.linux-vm 2>&1 | grep -E 'OS-SYNC-VM|subtest|!!!|Error|AssertionError'"
echo LINUX_RUN_DONE
