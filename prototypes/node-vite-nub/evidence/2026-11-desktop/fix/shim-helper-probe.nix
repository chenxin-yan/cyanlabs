# Issue #35 fix pass: what pnpm 12's .bin shim sees when it looks up its helpers (readlink, sed, printf)
# inside a build. The shim runs `command -p <helper>` (the shell's default path, /usr/bin:/bin) when
# `command -p -v <helper>` finds it, and the helper from PATH otherwise. The build always succeeds;
# its log is the evidence.
# Usage: OS_FLAKE=<flake ref> nix build --impure --no-link -L -f shim-helper-probe.nix --argstr nonce <unique>
{ nonce }:
let
  pkgs = (builtins.getFlake (builtins.getEnv "OS_FLAKE")).inputs.nixpkgs.legacyPackages.${builtins.currentSystem};
in
pkgs.runCommand "os-shim-helper-probe-${nonce}" { } ''
  for helper in readlink sed printf; do
    echo "== $helper"
    echo "command -p -v: $(command -p -v $helper || echo 'not found')"
    echo "command -v (PATH): $(command -v $helper || echo 'not found')"
    ls -l /usr/bin/$helper 2>&1 || true
    if command -p $helper --version </dev/null >/dev/null 2>&1; then r=0; else r=$?; fi
    echo "command -p $helper --version: exit $r"
  done
  echo "== the shim's sed call through command -p"
  if printf 'a\\b\n' | command -p sed -e 's,\\,/,g' 2>&1; then r=0; else r=$?; fi
  echo "exit $r"
  touch $out
''
