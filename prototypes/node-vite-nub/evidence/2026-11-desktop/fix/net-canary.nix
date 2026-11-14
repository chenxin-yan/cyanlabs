# Issue #35 fix pass: a derivation that tries to reach the network. In a sandboxed build it must fail.
# Usage: OS_FLAKE=<flake ref> nix build --impure --no-link -f net-canary.nix --argstr nonce <unique>
{ nonce }:
let
  pkgs = (builtins.getFlake (builtins.getEnv "OS_FLAKE")).inputs.nixpkgs.legacyPackages.${builtins.currentSystem};
in
pkgs.runCommand "os-sandbox-net-canary-${nonce}" { nativeBuildInputs = [ pkgs.curl ]; } ''
  # Plain HTTP: no CA bundle exists in a build, so HTTPS would fail before connecting.
  curl -sS --max-time 10 -o /dev/null http://cache.nixos.org/nix-cache-info
  echo "network reachable from the build" >$out
''
