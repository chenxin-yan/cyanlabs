{
  self,
  nixpkgs,
  home-manager,
  desktops,
}:
let
  inherit (nixpkgs) lib;
  systems = desktops ++ [ "aarch64-linux" ];
in
{
  packages = lib.genAttrs systems (
    system:
    import ./packages.nix {
      pkgs = nixpkgs.legacyPackages.${system};
      src = self.outPath;
      release = self.rev or "dev";
    }
  );

  apps = lib.genAttrs systems (system: {
    cy = {
      type = "app";
      meta.description = "Cy from the terminal";
      program = lib.getExe self.packages.${system}.cy;
    };
  });

  homeManagerModules.default = import ./home-manager.nix self.packages;
  nixosModules.default = import ./server.nix { inherit self; };

  checks = lib.genAttrs systems (
    system:
    let
      pkgs = nixpkgs.legacyPackages.${system};
      packages = self.packages.${system};
    in
    import ./checks.nix { inherit pkgs packages; }
    // lib.optionalAttrs (builtins.elem system desktops) {
      home-manager = import ./home-manager-check.nix {
        inherit pkgs home-manager;
        inherit (packages) cy;
        module = self.homeManagerModules.default;
      };
    }
    // lib.optionalAttrs (system == "x86_64-linux") {
      server-vm = import ./server-test.nix { inherit pkgs self; };
    }
  );
}
