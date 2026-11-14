# Issue #35 fix pass: a derivation that tries to reach the network. In a sandboxed build it must fail.
# Usage: OS_FLAKE=<flake ref> nix build --impure --no-link -f net-canary.nix --argstr nonce <unique>
{ nonce }:
let
  pkgs = (builtins.getFlake (builtins.getEnv "OS_FLAKE")).inputs.nixpkgs.legacyPackages.${builtins.currentSystem};
in
pkgs.runCommand "os-sandbox-net-canary-${nonce}" { nativeBuildInputs = [ pkgs.curl ]; } ''
  curl -sS --max-time 10 -o /dev/null https://cache.nixos.org/nix-cache-info
  echo "network reachable from the build" >$out
''
