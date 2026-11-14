# Issue #35 fix pass: which Node each step of the package build gets. pnpm_12 at the locked Nixpkgs is
# a native (Rust) binary; Nixpkgs' pnpm.nodejs-slim passthru is what fetchPnpmDeps puts on PATH.
# Usage: OS_FLAKE=<flake ref> nix eval --impure --json -f pnpm-node.nix
let
  flake = builtins.getFlake (builtins.getEnv "OS_FLAKE");
  os = flake.packages.${builtins.currentSystem}.os;
  nodes = drv: map (d: d.name) (builtins.filter (d: (d.pname or "") == "nodejs-slim") drv.nativeBuildInputs);
in
{
  pnpm = "${flake.inputs.nixpkgs.legacyPackages.${builtins.currentSystem}.pnpm_12}";
  dependencyFetchNodeOnPath = nodes os.pnpmDeps;
  packageBuildNodeOnPath = nodes os;
}
