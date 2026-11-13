# Issue #35 probe, VM test fixture only: the #32 API as the stand-in hub for reachability and
# release checks (GET /__probe/release). Built with the API's own `vp pack`, called directly
# (no `vp run`), from the same lockfile; not a release package: the build tree's node_modules
# stands in for `pnpm deploy --prod`, which needs registry metadata.
{ pkgs, lib }:
let
  root = ../.;
  noNodeModules = lib.fileset.fromSource (lib.sources.cleanSourceWith {
    src = root;
    filter = path: _: baseNameOf path != "node_modules";
  });
in
pkgs.stdenv.mkDerivation (finalAttrs: {
  pname = "os-api-stand-in";
  version = "0.0.0";
  src = lib.fileset.toSource {
    inherit root;
    fileset = lib.fileset.intersection noNodeModules (lib.fileset.unions [
      ../package.json
      ../pnpm-lock.yaml
      ../pnpm-workspace.yaml
      ../tsconfig.json
      ../vite.config.ts
      (lib.fileset.fileFilter (file: file.name == "package.json") ../apps)
      ../apps/api/src
      ../apps/api/vite.config.ts
      ../packages
    ]);
  };
  pnpmWorkspaces = [ "@probe/api..." ];
  pnpmDeps = pkgs.fetchPnpmDeps {
    inherit (finalAttrs) pname version src pnpmWorkspaces;
    pnpm = pkgs.pnpm_12;
    fetcherVersion = 5;
    hash = "sha256-tTaTMyOLQTa9DHeGUPuc6JgdXZguKQgib9nSrk1aEU8=";
  };
  nativeBuildInputs = [ pkgs.nodejs-slim_26 pkgs.pnpm_12 pkgs.pnpmConfigHook pkgs.makeWrapper ];
  buildPhase = ''
    runHook preBuild
    (cd apps/api && node_modules/.bin/vp pack)
    runHook postBuild
  '';
  installPhase = ''
    runHook preInstall
    mkdir -p $out/lib/apps $out/bin
    cp -r node_modules $out/lib/node_modules
    cp -r apps/api $out/lib/apps/api
    makeWrapper ${pkgs.nodejs-slim_26}/bin/node $out/bin/os-api-stand-in --add-flags $out/lib/apps/api/dist/main.mjs
    runHook postInstall
  '';
  # Hundreds of dependency files; nothing here is executed except Node on dist/main.mjs.
  dontFixup = true;
})
