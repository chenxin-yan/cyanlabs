# Issue #35 probe: Home Manager evaluation fixtures for homeManagerModules.default.
# `fixtures`: activation packages built with the real Home Manager (common settings in one module,
# per-host overrides in another, merged the ordinary way). `check`: eval-time assertions on the
# merged configuration (so `nix eval` of the other system's drvPath runs them), then a native build
# that inspects the rendered unit/plist/settings and runs `os` on the generated settings.
{ pkgs, home-manager, module }:
let
  inherit (pkgs) lib;
  inherit (pkgs.stdenv.hostPlatform) isDarwin;
  homeDir = if isDarwin then "/Users/alice" else "/home/alice";
  # Throwaway reference only; nix/home-manager-secret-scan.sh writes random bytes there and greps the outputs.
  tokenFile = "/tmp/os-nix-desktop-fixture/hub-token";
  configure = modules:
    home-manager.lib.homeManagerConfiguration {
      inherit pkgs;
      modules = [
        module
        { home = { username = "alice"; homeDirectory = homeDir; stateVersion = "26.05"; }; }
      ] ++ modules;
    };
  # What every machine shares; a host may replace the mkDefault values.
  common = {
    programs.os = {
      enable = true;
      settings = {
        root = "${homeDir}/Atlas";
        state = "${homeDir}/.local/state/os/sync";
        hub = {
          url = lib.mkDefault "http://hub.invalid:8787";
          inherit tokenFile;
        };
      };
    };
  };
  host = {
    programs.os = {
      sync.enable = true;
      settings.hub.url = "http://127.0.0.1:8787";
    };
  };
  fixtures = {
    cli-only = configure [ { programs.os.enable = true; } ];
    sync-disabled = configure [ common ];
    sync-enabled = configure [ common host ];
    # No Nix schema: an unknown key evaluates and builds; `os` refuses it.
    unknown-key = configure [ common host { programs.os.settings.surprise = true; } ];
  };
  refused = {
    # A Nix path would be copied into the store; the target never exists, so a missed refusal fails instead of copying.
    secret-path = configure [ common host { programs.os.settings.hub.tokenFile = lib.mkForce (/. + "/tmp/os-nix-desktop-fixture/absent-token"); } ];
    secret-store-string = configure [ common host { programs.os.settings.hub.tokenFile = lib.mkForce "${pkgs.emptyFile}"; } ];
  };
  has = fixture: path: lib.hasAttrByPath path fixtures.${fixture}.config;
  service = if isDarwin then [ "launchd" "agents" "os-sync" ] else [ "systemd" "user" "services" "os-sync" ];
  settingsLink = [ "xdg" "configFile" "os/sync.json" ];
  installed = fixture: builtins.elem fixtures.${fixture}.config.programs.os.package fixtures.${fixture}.config.home.packages;
  expectations = {
    "cli-only installs the package" = installed "cli-only";
    "cli-only has no service" = !has "cli-only" service;
    "cli-only has no settings file" = !has "cli-only" settingsLink;
    "sync-disabled has settings but no service" = has "sync-disabled" settingsLink && !has "sync-disabled" service;
    "sync-enabled has the service and the package" = has "sync-enabled" service && installed "sync-enabled";
    "host override wins over the common default" = fixtures.sync-enabled.config.programs.os.settings.hub.url == "http://127.0.0.1:8787";
    "common value kept" = fixtures.sync-enabled.config.programs.os.settings.root == "${homeDir}/Atlas";
    "secret reference stays a path string" = fixtures.sync-enabled.config.programs.os.settings.hub.tokenFile == tokenFile;
    "no lingering or global Home Manager setting changed" = fixtures.sync-enabled.config.systemd.user.startServices == fixtures.cli-only.config.systemd.user.startServices;
  } // lib.mapAttrs' (name: fixture: {
    name = "${name} is refused at evaluation";
    value = !(builtins.tryEval fixture.activationPackage.drvPath).success;
  }) refused;
  failed = lib.attrNames (lib.filterAttrs (_: ok: !ok) expectations);
in
{
  inherit fixtures refused;
  check =
    assert lib.assertMsg (failed == [ ]) "home-manager fixtures failed: ${lib.concatStringsSep "; " failed}";
    pkgs.runCommand "home-manager-fixtures"
      {
        nativeBuildInputs = [ pkgs.python3 ];
        os = fixtures.sync-enabled.config.programs.os.package;
        generations = builtins.toJSON (lib.mapAttrs (_: fixture: fixture.activationPackage) fixtures);
        expectations = builtins.toJSON expectations;
        inherit tokenFile homeDir;
        platform = if isDarwin then "darwin" else "linux";
      }
      ''
        echo "eval-time expectations: $expectations"
        python3 ${./home-manager-fixtures.py} | tee $out
      '';
}
