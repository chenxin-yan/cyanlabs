{
  description = "Cy: a single-user personal operating system";
  # Follow the branch; flake.lock holds the revision (`nix flake update` bumps it).
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs =
    { nixpkgs, ... }:
    {
      devShells = nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-darwin" ] (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.mkShell {
            packages = [
              pkgs.nodejs_26
              pkgs.pnpm_12
              pkgs.nixfmt
              pkgs.postgresql_18
              pkgs.restic
            ];
          };
        }
      );
    };
}
