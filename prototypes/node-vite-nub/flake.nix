{
  description = "Disposable Node/Vite+ compatibility probe for OS issues 32 and 35";
  # Follow the branch; flake.lock holds the revision (`nix flake update` bumps it).
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  # Same: flake.lock holds the Home Manager revision, which follows the locked Nixpkgs.
  inputs.home-manager = {
    url = "github:nix-community/home-manager";
    inputs.nixpkgs.follows = "nixpkgs";
  };
  outputs = { self, nixpkgs, home-manager, ... }:
    let
      inherit (nixpkgs) lib;
      systems = [ "x86_64-linux" "aarch64-darwin" ];
      forSystems = f: lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      # A `path:` flake of a used checkout would otherwise copy installed node_modules into the source.
      noNodeModules = lib.fileset.fromSource (lib.sources.cleanSourceWith {
        src = ./.;
        filter = path: _: baseNameOf path != "node_modules";
      });
      # Only what `crust build` reads: the workspace manifests and lockfile (pnpm checks every
      # importer against the lockfile) plus the CLI and the packages it bundles, and the
      # unbundled Sync prototype files the CLI loads at runtime.
      src = lib.fileset.toSource {
        root = ./.;
        fileset = lib.fileset.intersection noNodeModules (lib.fileset.unions [
          ./package.json
          ./pnpm-lock.yaml
          ./pnpm-workspace.yaml
          ./tsconfig.json
          (lib.fileset.fileFilter (file: file.name == "package.json") ./apps)
          ./apps/cli/src
          ./apps/cli/sync-prototype
          ./packages
        ]);
      };
      osFor = pkgs:
        pkgs.stdenv.mkDerivation (finalAttrs: {
          pname = "os";
          inherit ((lib.importJSON ./apps/cli/package.json)) version;
          inherit src;
          # `@probe/cli...`: the CLI and its workspace dependencies; the rest of the workspace is not installed.
          pnpmWorkspaces = [ "@probe/cli..." ];
          pnpmDeps = pkgs.fetchPnpmDeps {
            inherit (finalAttrs) pname version src pnpmWorkspaces;
            pnpm = pkgs.pnpm_12;
            fetcherVersion = 5;
            hash = "sha256-RZIQrMxJMzcvd21P1K+mzUZCwVUl8ZAZv3Fl+RhHHFE=";
          };
          nativeBuildInputs = [ pkgs.nodejs-slim_26 pkgs.pnpm_12 pkgs.pnpmConfigHook pkgs.makeWrapper ]
            ++ lib.optional pkgs.stdenv.hostPlatform.isLinux pkgs.autoPatchelfHook;
          # Crust's embedded Bun is a generic dynamically linked ELF on Linux; give it the Nix loader.
          preBuild = lib.optionalString pkgs.stdenv.hostPlatform.isLinux ''
            autoPatchelf node_modules/.pnpm/@crustjs+crust-linux-x64@*/node_modules/@crustjs/crust-linux-x64/bin
          '';
          buildPhase = ''
            runHook preBuild
            cd apps/cli
            node_modules/.bin/crust build
            cd ../..
            runHook postBuild
          '';
          installPhase = ''
            runHook preInstall
            mkdir -p $out/lib $out/share/os $out/bin
            cp -r apps/cli/.crust/root $out/lib/os
            mv $out/lib/os/skills $out/share/os/skills
            # `sync run` imports the vendored Sync prototype from <package root>/sync-prototype at runtime.
            cp -r apps/cli/sync-prototype $out/lib/os/sync-prototype
            # The runtime skill() extension resolves <package root>/skills.
            ln -s ../../share/os/skills $out/lib/os/skills
            makeWrapper ${pkgs.nodejs-slim_26}/bin/node $out/bin/os --add-flags $out/lib/os/bin/stack-probe.js
            runHook postInstall
          '';
        });
      homeManagerFixtures = pkgs: import ./nix/home-manager-fixtures.nix {
        inherit pkgs home-manager;
        module = self.homeManagerModules.default;
      };
    in {
      homeManagerModules.default = import ./nix/home-manager.nix { inherit self; };
      packages = forSystems (pkgs: rec {
        os = osFor pkgs;
        default = os;
      });
      apps = forSystems (pkgs: {
        os = { type = "app"; program = "${osFor pkgs}/bin/os"; };
      });
      checks = forSystems (pkgs:
        let os = osFor pkgs;
        in {
          inherit os;
          # No checkout and an empty HOME; no network only where the Nix sandbox is on (Linux here).
          # With `sandbox = true` on darwin the package does not build (pnpm's .bin shim, RESULTS fix pass).
          os-smoke = pkgs.runCommand "os-smoke" { } ''
            bash ${./tooling/package-smoke.sh} ${os} | tee $out
          '';
          # The runtime closure holds Node and the bundle, none of the build toolchain.
          os-closure = pkgs.runCommand "os-closure" { } ''
            cat ${pkgs.closureInfo { rootPaths = [ os ]; }}/store-paths | tee $out
            if grep -E 'pnpm|crust|vite|rolldown|oxc|-source$|node_modules' $out; then
              echo "build-only path in the runtime closure"; exit 1
            fi
          '';
          home-manager-fixtures = (homeManagerFixtures pkgs).check;
        } // lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
          # Real systemd user manager in a throwaway NixOS VM (needs KVM).
          linux-vm = import ./nix/linux-vm.nix {
            inherit pkgs home-manager os;
            module = self.homeManagerModules.default;
          };
        });
      devShells = forSystems (pkgs: {
        default = pkgs.mkShell {
          # postgresql_18: client/server tools for the disposable test cluster (with-postgres.sh).
          packages = [ pkgs.nodejs_26 pkgs.pnpm_12 pkgs.playwright-driver.browsers pkgs.postgresql_18 ];
          # @playwright/test must equal pkgs.playwright-driver.version; never run `playwright install`.
          PLAYWRIGHT_BROWSERS_PATH = "${pkgs.playwright-driver.browsers}";
          PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
        };
      });
    };
}
