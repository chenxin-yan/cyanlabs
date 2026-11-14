# Issue #35 fix pass: the package derivation with a preBuild that prints what pnpm's .bin shim will
# see (PATH and its helpers) right before `crust build`; the build itself is unchanged and may fail.
# Usage: OS_FLAKE=<flake ref> nix build --impure --no-link -L -f package-path-probe.nix --argstr nonce <unique>
{ nonce }:
let
  flake = builtins.getFlake (builtins.getEnv "OS_FLAKE");
  os = flake.packages.${builtins.currentSystem}.os;
in
os.overrideAttrs (old: {
  pname = "os-path-probe-${nonce}";
  preBuild = ''
    echo "PATH entries:"; tr : '\n' <<<"$PATH"
    for helper in readlink sed printf dirname uname; do
      echo "$helper: PATH -> $(command -v $helper || echo none); default path -> $(command -p -v $helper || echo none)"
    done
    sed -n 1p apps/cli/node_modules/.bin/crust
  '' + (old.preBuild or "");
})
