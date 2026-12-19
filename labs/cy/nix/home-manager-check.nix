{
  pkgs,
  home-manager,
  module,
  cy,
}:
let
  configure =
    settings:
    (home-manager.lib.homeManagerConfiguration {
      inherit pkgs;
      modules = [
        module
        {
          home = {
            username = "alice";
            homeDirectory = if pkgs.stdenv.hostPlatform.isDarwin then "/Users/alice" else "/home/alice";
            stateVersion = "26.05";
          };
          programs.cy = settings;
        }
      ];
    }).config;
  settings = {
    enable = true;
    server = "https://cy.example.com";
  };
  enabled = configure settings;
  disabled = configure { };
  custom = configure (settings // { package = pkgs.hello; });
  file = enabled.xdg.configFile."cy/config.json";
in
assert builtins.elem cy enabled.home.packages;
assert builtins.fromJSON file.text == { inherit (settings) server; };
assert builtins.elem pkgs.hello custom.home.packages && !(builtins.elem cy custom.home.packages);
assert !(builtins.elem cy disabled.home.packages) && !(disabled.xdg.configFile ? "cy/config.json");
file.source
