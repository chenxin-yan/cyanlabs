# Issue #35 probe: Home Manager generations of homeManagerModules.default for the user `admin` of a
# throwaway Tart macOS VM, plus the fixtures the lifecycle driver (darwin-vm.mjs) needs. Built and
# activated inside that VM only (`<generation>/activate`, what `home-manager switch` runs after
# building); nothing here is activated on the Mac host.
{ pkgs, home-manager, module, os }:
let
  inherit (pkgs) lib;
  osNext = import ./os-next.nix { inherit os; };
  home = "/Users/admin";
  generation = modules:
    (home-manager.lib.homeManagerConfiguration {
      inherit pkgs;
      modules = [
        module
        {
          home = { username = "admin"; homeDirectory = home; stateVersion = "26.05"; };
          programs.os = {
            enable = true;
            # No `hub.prototypeHub`: the prototype hub needs a container runtime, which this VM
            # cannot run (no nested virtualization). The #32 API answers reachability and release.
            settings = {
              root = "${home}/atlas";
              state = "${home}/.local/state/os/sync";
              hub = {
                url = "http://127.0.0.1:8787";
                tokenFile = "${home}/.config/os-secrets/hub-token";
              };
            };
          };
        }
      ] ++ modules;
    }).activationPackage;
  changed = { programs.os.sync.enable = true; programs.os.settings.hub.url = lib.mkForce "http://localhost:8787"; };
in
{
  generations = {
    # CLI and settings only; also the persistent disablement.
    off = generation [ ];
    on = generation [ { programs.os.sync.enable = true; } ];
    # A changed setting (same endpoint, different spelling): new settings file, new plist.
    config = generation [ changed ];
    # The coordinated update: the next release with the same settings as `config`.
    update = generation [ changed { programs.os.package = osNext; } ];
    # `config` with a small log bound and a short check interval (VM fixture) so the log
    # retention agent acts during the test; the Sync agent's plist is the same as in `config`.
    retention = generation [ changed { programs.os.sync.macosLog = { maxBytes = 2048; checkInterval = 10; }; } ];
    # The hub on an unroutable address (192.0.2.1, TEST-NET-1): every reachability probe hangs in
    # connect until its timeout (stop-probe phase).
    unroutable = generation [ { programs.os.sync.enable = true; programs.os.settings.hub.url = lib.mkForce "http://192.0.2.1:8788"; } ];
  };
  inherit os osNext;
  apiStandIn = import ./api-stand-in.nix { inherit pkgs lib; };
  node = "${pkgs.nodejs-slim_26}/bin/node";
}
