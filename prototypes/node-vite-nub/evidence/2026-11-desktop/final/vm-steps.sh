#!/bin/bash
# Issue #35 final pass, run inside the throwaway Tart VM (as admin) from the copied source.
# Usage: vm-steps.sh build|red-build|cases|race|hm-repro
#   build      the package, the Home Manager generations and fixtures (nix/darwin-vm.nix); writes
#              ~/values.json and ~/node-path for nix/darwin-vm.mjs
#   red-build  the same from a copy without the explicit `sync run` exit (Q49 mutant); ~/values-red.json
#   cases      the portable sync cases against the package (scratch dir and HOME under /tmp)
#   race       the first-bind race, 300 iterations per variant, against the package
#   hm-repro   fix/upstream-home-manager-draft.md's reproduction: activate rev1, then rev2 (the tested
#              command; exit is its status), then what launchd lists afterwards
set -uo pipefail
. /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh
cd "$(dirname "$0")/../../.."
P=$PWD
FIX=evidence/2026-11-desktop/mac-vm/vm-fixtures.nix
GENS="generations.off generations.on generations.config generations.update generations.retention generations.unroutable apiStandIn os osNext"
NOISE='Mapping|interpreter directive|Progress'
node() { "$(cat ~/node-path)" "$@"; }
case $1 in
build)
  set -e
  export OS_FLAKE=path:$P
  nix build --impure -f $FIX $GENS --no-link --print-out-paths -L 2>&1 | grep -vE "$NOISE" | tail -40
  nix eval --impure --raw -f $FIX values >~/values.json
  nix eval --impure --raw -f $FIX node >~/node-path
  cat ~/values.json; echo
  echo "package: $(nix eval --raw path:$P#packages.aarch64-darwin.os.outPath)"
  nix flake metadata path:$P --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const n=JSON.parse(s).locks.nodes;console.log(JSON.stringify({nixpkgs:n.nixpkgs.locked.rev,homeManager:n["home-manager"].locked.rev}))})'
  ;;
red-build)
  set -e
  rm -rf ~/probe-red && cp -R ~/probe ~/probe-red
  R=$HOME/probe-red/prototypes/node-vite-nub
  sed -i '' '/if (syncRun) process.stderr.write/d' $R/apps/cli/src/cli.ts
  diff -u $P/apps/cli/src/cli.ts $R/apps/cli/src/cli.ts || true
  export OS_FLAKE=path:$R
  nix build --impure -f $FIX generations.config generations.unroutable os --no-link --print-out-paths -L 2>&1 | grep -vE "$NOISE" | tail -20
  nix eval --impure --raw -f $FIX values >~/values-red.json
  cat ~/values-red.json; echo
  ;;
cases | race)
  OS=$(nix eval --raw path:$P#packages.aarch64-darwin.os.outPath)
  echo "OS_CLI=$OS/bin/os"
  X=$(mktemp -d /tmp/os-nix-desktop-$1.XXXXXX)
  if [ $1 = cases ]; then
    OS_CLI=$OS/bin/os SYNC_CASES_DIR=$X node apps/cli/test/sync/sync-cases.mjs
  else
    OS_CLI=$OS/bin/os SYNC_CASES_DIR=$X node apps/cli/test/sync/bind-race.mjs 300
  fi
  s=$?
  echo "scratch left behind: $(ls -A $X)"
  rm -rf $X
  exit $s
  ;;
hm-repro)
  export OS_FLAKE=path:$P
  agent=gui/$(id -u)/org.nix-community.home.slow-stop
  show() { echo "== $1: launchctl print $agent"; launchctl print $agent 2>&1 | grep -E '^[[:space:]]*(state|pid|program|last exit code) =|Could not find' || true; }
  G1=$(nix build --impure --no-link --print-out-paths -f evidence/2026-11-desktop/final/hm-repro.nix rev1) || exit 1
  G2=$(nix build --impure --no-link --print-out-paths -f evidence/2026-11-desktop/final/hm-repro.nix rev2) || exit 1
  sw_vers
  echo "rev1: $G1"
  echo "rev2: $G2"
  echo "== activate rev1"
  $G1/activate 2>&1 || exit 1
  sleep 3
  show "after rev1"
  ps -o pid,command -ax | grep '[e]cho rev' || true
  echo "== activate rev2"
  start=$(date +%s)
  $G2/activate 2>&1
  s=$?
  echo "== rev2 activation exit $s after $(( $(date +%s) - start )) s"
  show "right after rev2"
  sleep 12
  show "12 s later"
  ps -o pid,command -ax | grep '[e]cho rev' || echo "no slow-stop process"
  exit $s
  ;;
esac
