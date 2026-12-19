{
  description = "Cyanlabs development shells";
  # Follow the branch; flake.lock holds the revision (`nix flake update` bumps it).
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs =
    { nixpkgs, ... }:
    {
      devShells = nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-darwin" ] (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          shared = pkgs.mkShell {
            packages = [
              pkgs.nodejs_26
              pkgs.pnpm_12
              pkgs.nixfmt
            ];
          };
        in
        {
          default = shared;
          cy = import ./labs/cy/nix/dev-shell.nix { inherit pkgs shared; };
          schwa = import ./labs/schwa/nix/dev-shell.nix { inherit pkgs shared; };
        }
      );
    };
}
