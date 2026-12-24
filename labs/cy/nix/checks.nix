{ pkgs, packages }:
let
  inherit (packages) cy server;
in
{
  cy = pkgs.runCommand "cy-smoke" { } ''
    export HOME="$TMPDIR/home"
    test "$(PATH= CY_RELEASE=ignored ${pkgs.lib.getExe cy} --version)" = 'cy v${cy.version}'
    grep -F 'version: "${cy.version}"' ${cy}/share/cy/skills/cy/SKILL.md
    test -s ${cy}/share/cy/skills/cy/commands/status.md
    touch "$out"
  '';
}
// pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
  server = pkgs.runCommand "cy-server-smoke" { } ''
    diff -r ${../packages/db/migrations} ${server}/dist/migrations
    # Missing configuration must stop each entry point after loading its production imports.
    for entry in main migrate backup; do
      if ${server.nodejs}/bin/node ${server}/dist/"$entry".mjs >log 2>&1; then
        exit 1
      fi
      grep -F CY_POSTGRES_SOCKET log || { cat log; exit 1; }
    done
    touch "$out"
  '';
}
