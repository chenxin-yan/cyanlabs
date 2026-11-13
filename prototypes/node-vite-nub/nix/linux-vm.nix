# Issue #35 probe: the Linux Sync lifecycle in a throwaway NixOS test VM, with the real systemd
# user manager and Home Manager generations of homeManagerModules.default activated for a normal
# user (`<generation>/activate`, what `home-manager switch` runs after building). Nothing here
# touches the host's user manager, Home Manager, lingering or dotfiles.
{ pkgs, home-manager, module, os }:
let
  inherit (pkgs) lib;
  apiStandIn = import ./api-stand-in.nix { inherit pkgs lib; };
  # The next release for the coordinated update: the same sources with the release bumped. Fixture only.
  osNext = os.overrideAttrs (old: {
    version = "0.0.1";
    # The source is patched below, so the unchanged src is intended.
    __intentionallyOverridingVersion = true;
    inherit (os) pnpmDeps;
    postPatch = (old.postPatch or "") + ''
      substituteInPlace apps/cli/src/cli.ts --replace-fail "const release = '0.0.0';" "const release = '0.0.1';"
      substituteInPlace apps/cli/package.json --replace-fail '"version": "0.0.0"' '"version": "0.0.1"'
    '';
  });
  # The Sync prototype's scratch hub database (with-sync-hub.sh), same pinned digest.
  hubImage = pkgs.dockerTools.pullImage {
    imageName = "docker.io/library/postgres";
    imageDigest = "sha256:4aabea78cf39b90e834caf3af7d602a18565f6fe2508705c8d01aa63245c2e20";
    hash = "sha256-JVCopc65OttonpAiGy71hx/ngKkelmou+35sr1/R6C8=";
    finalImageName = "os-sync-hub-postgres";
    finalImageTag = "pinned";
    os = "linux";
    arch = "amd64";
  };
  home = "/home/alice";
  generation = modules:
    (home-manager.lib.homeManagerConfiguration {
      inherit pkgs;
      modules = [
        module
        {
          home = { username = "alice"; homeDirectory = home; stateVersion = "26.05"; };
          programs.os = {
            enable = true;
            settings = {
              root = "${home}/atlas";
              state = "${home}/.local/state/os/sync";
              hub = {
                url = "http://127.0.0.1:8787";
                tokenFile = "${home}/.config/os-secrets/hub-token";
                prototypeHub = "${home}/hub";
              };
            };
          };
        }
        # VM wiring, not module behavior: the prototype hub is reached through rootless podman.
        ({ config, ... }: lib.mkIf config.programs.os.sync.enable {
          systemd.user.services.os-sync.Service.Environment = [
            "SYNC_PROTOTYPE_CONTAINER_CLI=podman"
            "PATH=/run/wrappers/bin:/run/current-system/sw/bin"
          ];
        })
      ] ++ modules;
    }).activationPackage;
  generations = {
    # CLI and settings only; also the persistent disablement.
    off = generation [ ];
    on = generation [ { programs.os.sync.enable = true; } ];
    # A changed setting (same endpoint, different spelling): new settings file, new unit.
    config = generation [ { programs.os.sync.enable = true; programs.os.settings.hub.url = lib.mkForce "http://localhost:8787"; } ];
    # The coordinated update: the next release with the same settings as `config`.
    update = generation [ { programs.os.sync.enable = true; programs.os.settings.hub.url = lib.mkForce "http://localhost:8787"; programs.os.package = osNext; } ];
  };
  values = builtins.toJSON {
    generations = lib.mapAttrs (_: toString) generations;
    os = "${os}";
    osNext = "${osNext}";
    node = "${pkgs.nodejs-slim_26}/bin/node";
    helper = "${./linux-vm-helper.mjs}";
    hubImage = "${hubImage}";
  };
in
pkgs.testers.runNixOSTest {
  name = "os-sync-linux-lifecycle";
  nodes.machine = {
    virtualisation = {
      memorySize = 3072;
      cores = 2;
      diskSize = 6144;
      podman.enable = true;
      # Store paths built in the VM (the Home Manager profile) must survive the reboots.
      writableStoreUseTmpfs = false;
      additionalPaths = builtins.attrValues generations ++ [ hubImage ];
    };
    environment.systemPackages = [ pkgs.curl ];
    users.users.alice = {
      isNormalUser = true;
      password = "foobar";
      uid = 1000;
    };
    # The stand-in hub: absent at boot; the test starts, stops and re-releases it.
    systemd.services.os-api = {
      description = "#32 API as the Sync stand-in hub (VM fixture)";
      environment.PORT = "8787";
      serviceConfig.ExecStart = "${apiStandIn}/bin/os-api-stand-in";
      serviceConfig.SuccessExitStatus = 130;
    };
  };
  testScript = ''
    import json
    values = json.loads(${builtins.toJSON values})
  '' + builtins.readFile ./linux-vm.py;
}
