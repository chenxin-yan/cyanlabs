{
  description = "Disposable Node/Vite+ compatibility probe for OS issue 32";
  # Follow the branch; flake.lock holds the revision (`nix flake update` bumps it).
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs = { nixpkgs, ... }:
    let
      pkgs = import nixpkgs { system = "x86_64-linux"; };
    in {
      devShells.x86_64-linux.default = pkgs.mkShell {
        # postgresql_18: client/server tools for the disposable test cluster (with-postgres.sh).
        packages = [ pkgs.nodejs_26 pkgs.pnpm_12 pkgs.playwright-driver.browsers pkgs.postgresql_18 ];
        # @playwright/test must equal pkgs.playwright-driver.version; never run `playwright install`.
        PLAYWRIGHT_BROWSERS_PATH = "${pkgs.playwright-driver.browsers}";
        PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
      };
    };
}
