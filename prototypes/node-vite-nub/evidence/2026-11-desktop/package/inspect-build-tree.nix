# Usage: nix build --impure -f inspect-build-tree.nix --argstr flake <flake ref> --argstr system <system>
# The package derivation up to its installed node_modules (same pnpmDeps, same pnpmConfigHook),
# then a listing instead of `crust build`: packages with install scripts, platform-native
# packages, and what the embedded Crust Bun executable links against before any patching.
{ flake, system }:
let
  f = builtins.getFlake flake;
  pkgs = f.inputs.nixpkgs.legacyPackages.${system};
  os = f.packages.${system}.os;
  bunPackage = if pkgs.stdenv.hostPlatform.isLinux then "crust-linux-x64" else "crust-darwin-arm64";
in
os.overrideAttrs (old: {
  name = "os-build-tree-inspection";
  nativeBuildInputs = old.nativeBuildInputs ++ [ pkgs.jq pkgs.file ]
    ++ pkgs.lib.optional pkgs.stdenv.hostPlatform.isDarwin pkgs.cctools;
  preBuild = "";
  buildPhase = ''
    mkdir $out
    for p in node_modules/.pnpm/*/node_modules/*/package.json node_modules/.pnpm/*/node_modules/@*/*/package.json; do
      [ -L "$(dirname "$p")" ] && continue
      echo "$p" >>$out/scanned-package-json
      jq -r 'select(.scripts // {} | has("preinstall") or has("install") or has("postinstall")) | "\(.name)@\(.version) \(.scripts | {preinstall, install, postinstall} | tostring)"' "$p"
    done | sort -u >$out/install-scripts
    echo "scanned package.json files: $(wc -l <$out/scanned-package-json)"
    echo "packages with preinstall/install/postinstall: $(wc -l <$out/install-scripts)"
    cat $out/install-scripts
    echo "platform-native packages installed for this host:"
    ls node_modules/.pnpm | grep -E 'binding-|crust-(linux|darwin)|lightningcss-' | tee $out/native
    bun=$(echo node_modules/.pnpm/@crustjs+${bunPackage}@*/node_modules/@crustjs/${bunPackage}/bin/crust-bun-*)
    echo "embedded Bun: $bun"
    file -L "$bun" | sed 's|^.*/bin/|bin/|'
    ${if pkgs.stdenv.hostPlatform.isLinux then ''
      readelf -l "$bun" | grep -i 'interpreter'
      readelf -d "$bun" | grep NEEDED
    '' else ''
      otool -L "$bun"
      /usr/bin/codesign -dv "$bun" 2>&1 || echo "codesign not available in the build environment"
    ''}
  '';
  installPhase = "true";
})
