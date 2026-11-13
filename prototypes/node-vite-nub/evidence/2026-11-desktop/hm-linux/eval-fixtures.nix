# Evidence helper for `nix eval --impure -f`: the Home Manager fixtures of the flake ref in OS_FLAKE
# for the system in OS_SYSTEM.
let
  f = builtins.getFlake (builtins.getEnv "OS_FLAKE");
in
import (f.outPath + "/nix/home-manager-fixtures.nix") {
  pkgs = f.inputs.nixpkgs.legacyPackages.${builtins.getEnv "OS_SYSTEM"};
  inherit (f.inputs) home-manager;
  module = f.homeManagerModules.default;
}
