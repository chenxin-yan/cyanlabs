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
          cy = pkgs.mkShell {
            inputsFrom = [ shared ];
            packages = [
              pkgs.postgresql_18
              pkgs.restic
            ];
          };
        }
      );
    };
}
