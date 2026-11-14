#!/usr/bin/env bash
# Issue #35 probe: the fixtures reference /tmp/os-nix-desktop-fixture/hub-token. This writes random
# throwaway bytes there, evaluates and builds checks.<system>.home-manager-fixtures (rebuilding the
# check so it runs with the file present), then greps for those bytes in every store path of the
# check's derivation closure (.drv files and sources), the realised fixture generations' closures and
# the build log. The bytes are never printed; the file is removed at the end.
# Scope: with the Linux sandbox the build has a private /tmp and cannot read the token file, so on
# Linux the scan shows the evaluation keeps the bytes out (the refusal of Nix paths), not a build.
# Usage, from the probe dir: nix/home-manager-secret-scan.sh <flake ref> <system>  (bash 3.2 compatible)
set -euo pipefail
flake=$1 system=$2
dir=/tmp/os-nix-desktop-fixture
token=$dir/hub-token
mkdir -p "$dir"
chmod 700 "$dir"
trap 'rm -rf "$dir"' EXIT
(umask 077 && head -c 24 /dev/urandom | base64 >"$token")
check="$flake#checks.$system.home-manager-fixtures"
drv=$(nix eval --raw "$check.drvPath")
# The check must already be built (--rebuild needs a previous output); no fallback, so a failed rebuild fails the scan.
nix build --no-link --rebuild -L "$check" >"$dir/build.log" 2>&1
out=$(nix eval --raw "$check.outPath")
gens=$(nix eval --raw "$check.generations" | grep -o '/nix/store/[^"]*')
echo "check: $drv -> $out"
echo "fixture generations:"; echo "$gens"
paths=$( { nix-store -qR "$drv"; for g in $gens; do nix-store -qR "$g"; done; echo "$out"; } | sort -u)
echo "store paths scanned: $(wc -l <<<"$paths" | tr -d ' ')"
echo "bytes scanned: $(du -sck $paths 2>/dev/null | tail -1 | cut -f1) KiB"
# Positive control: the same grep finds the bytes in the token file itself.
[ "$(grep -rlF -f "$token" "$dir")" = "$token" ] && echo 'positive control: the scan finds the bytes in the token file only'
found=0
grep -rlF -f "$token" $paths && found=1
grep -qF -f "$token" "$dir/build.log" && { echo 'secret bytes in the build log'; found=1; }
grep -q 'PASS os accepts the generated settings' "$dir/build.log" || grep -q 'PASS os accepts the generated settings' "$out" || { echo 'check did not pass'; found=1; }
echo "secret file referenced by path in the generated settings: $(grep -c "$token" "$out") line(s) of the check output"
if [ "$found" = 0 ]; then echo 'secret bytes found: none'; else echo 'SECRET BYTES FOUND'; exit 1; fi
