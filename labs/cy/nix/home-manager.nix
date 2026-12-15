packages:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.programs.cy;
  system = pkgs.stdenv.hostPlatform.system;
in
{
  options.programs.cy = {
    enable = lib.mkEnableOption "the Cy CLI";
    package = lib.mkPackageOption packages.${system} "cy" {
      pkgsText = "cy.packages.${system}";
    };
    server = lib.mkOption {
      type = lib.types.nonEmptyStr;
      example = "https://cy.example.com";
      description = "Non-secret server address for the Cy CLI.";
    };
  };

  config = lib.mkIf cfg.enable {
    home.packages = [ cfg.package ];
    xdg.configFile."cy/config.json".text = builtins.toJSON { inherit (cfg) server; };
  };
}
