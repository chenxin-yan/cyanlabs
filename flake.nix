{
  description = "Cyanlabs development shells";
  # Follow the branches; flake.lock holds the revisions.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  inputs.home-manager = {
    url = "github:nix-community/home-manager";
    inputs.nixpkgs.follows = "nixpkgs";
  };
  outputs =
    {
      self,
      nixpkgs,
      home-manager,
    }:
    let
      desktops = [
        "x86_64-linux"
        "aarch64-darwin"
      ];
    in
    {
      devShells = nixpkgs.lib.genAttrs desktops (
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
    }
    // import ./labs/cy/nix/outputs.nix {
      inherit
        self
        nixpkgs
        home-manager
        desktops
        ;
    };
}
