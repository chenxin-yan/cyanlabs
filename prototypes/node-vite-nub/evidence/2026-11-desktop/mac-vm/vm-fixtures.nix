# Evidence helper for `nix build|eval --impure -f`: nix/darwin-vm.nix of the flake ref in OS_FLAKE
# (aarch64-darwin). `values` is the store-path JSON the driver reads.
let
  f = builtins.getFlake (builtins.getEnv "OS_FLAKE");
  vm = import (f.outPath + "/nix/darwin-vm.nix") {
    pkgs = f.inputs.nixpkgs.legacyPackages.aarch64-darwin;
    inherit (f.inputs) home-manager;
    module = f.homeManagerModules.default;
    os = f.packages.aarch64-darwin.os;
  };
in
vm // {
  values = builtins.toJSON {
    generations = builtins.mapAttrs (_: toString) vm.generations;
    os = "${vm.os}";
    osNext = "${vm.osNext}";
    api = "${vm.apiStandIn}/bin/os-api-stand-in";
    inherit (vm) node;
    # Test-only enrollment, the same helper the Linux VM test uses.
    helper = "${f.outPath}/nix/linux-vm-helper.mjs";
  };
}
