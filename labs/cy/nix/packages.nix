{
  pkgs,
  src,
  release,
}:
let
  inherit (pkgs) lib;
  inherit (pkgs.stdenv.hostPlatform) isLinux node;
  nodejs = pkgs.nodejs-slim_26;
  pnpm = pkgs.pnpm_12;
  common = {
    inherit src;
    version = release;
    CY_RELEASE = release;
    pnpmDeps = pkgs.fetchPnpmDeps {
      pname = "cy";
      inherit pnpm src;
      fetcherVersion = 5;
      hash = "sha256-FtmhQ6P/H9u7KMa6n8542unOjb1M1WMSZrFMV8p3xaw=";
    };
    nativeBuildInputs = [
      nodejs
      pnpm
      pkgs.pnpmConfigHook
    ];
  };
in
# The Nixpkgs pnpm hooks set pmOnFail to ignore, so check the workspace pin here.
assert pnpm.version == (lib.importJSON ../../../package.json).engines.pnpm;
{
  cy = pkgs.stdenvNoCC.mkDerivation (
    common
    // {
      pname = "cy";
      meta.mainProgram = "cy";
      nativeBuildInputs =
        common.nativeBuildInputs ++ [ pkgs.makeWrapper ] ++ lib.optional isLinux pkgs.autoPatchelfHook;
      # Crust builds with an embedded Bun that needs the Nix ELF interpreter.
      preBuild = lib.optionalString isLinux ''
        autoPatchelf node_modules/.pnpm/@crustjs+cli-linux-${node.arch}@*/node_modules/@crustjs/cli-linux-${node.arch}/bin
      '';
      buildPhase = ''
        runHook preBuild
        (cd labs/cy/apps/cli && node_modules/.bin/crust build --define process.env.CY_RELEASE="$CY_RELEASE")
        runHook postBuild
      '';
      installPhase = ''
        runHook preInstall
        mkdir -p "$out/share" "$out/bin"
        cp -r labs/cy/apps/cli/.crust/root "$out/share/cy"
        makeWrapper ${nodejs}/bin/node "$out/bin/cy" --add-flags "$out/share/cy/bin/cy.js"
        runHook postInstall
      '';
    }
  );
}
// lib.optionalAttrs isLinux {
  server = pkgs.stdenvNoCC.mkDerivation (
    common
    // {
      pname = "cy-server";
      passthru = { inherit nodejs; };
      buildPhase = ''
        runHook preBuild
        (cd labs/cy/apps/api && node_modules/.bin/vp pack)
        runHook postBuild
      '';
      installPhase = ''
        runHook preInstall
        pnpm --filter @cy/api deploy --prod --offline --frozen-lockfile "$TMPDIR/api"
        mkdir -p "$out"
        cp -r "$TMPDIR/api"/{dist,node_modules,package.json} "$out/"
        runHook postInstall
      '';
    }
  );
}
