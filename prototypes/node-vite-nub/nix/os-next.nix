# Issue #35 probe, VM fixture only: the next release for the coordinated update, the same sources
# with the release bumped.
{ os }:
os.overrideAttrs (old: {
  version = "0.0.1";
  # The source is patched below, so the unchanged src is intended.
  __intentionallyOverridingVersion = true;
  inherit (os) pnpmDeps;
  postPatch = (old.postPatch or "") + ''
    substituteInPlace apps/cli/src/cli.ts --replace-fail "const release = '0.0.0';" "const release = '0.0.1';"
    substituteInPlace apps/cli/package.json --replace-fail '"version": "0.0.0"' '"version": "0.0.1"'
  '';
})
