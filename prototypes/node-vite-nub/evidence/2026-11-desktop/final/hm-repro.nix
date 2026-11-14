# Issue #35 final pass: the minimal reproduction in fix/upstream-home-manager-draft.md. Two Home
# Manager generations for the user `admin` of the throwaway Tart VM with one trivial LaunchAgent that
# needs about 3 s to stop; they differ only in `rev`. Home Manager and Nixpkgs are this flake's locked
# inputs. Built with `nix build --impure -f` (OS_FLAKE = the flake ref) and activated inside the VM only.
let
  f = builtins.getFlake (builtins.getEnv "OS_FLAKE");
  pkgs = f.inputs.nixpkgs.legacyPackages.aarch64-darwin;
  # The module as the draft shows it.
  slowStop = rev: {
    launchd.agents.slow-stop = {
      enable = true;
      config = {
        # Takes about 3 s to exit after SIGTERM.
        ProgramArguments = [ "/bin/sh" "-c" "trap 'sleep 3; exit 0' TERM; echo rev ${rev}; while :; do sleep 1; done" ];
        RunAtLoad = true;
        KeepAlive = true;
        ExitTimeOut = 10;
      };
    };
  };
  generation = rev:
    (f.inputs.home-manager.lib.homeManagerConfiguration {
      inherit pkgs;
      modules = [
        { home = { username = "admin"; homeDirectory = "/Users/admin"; stateVersion = "26.05"; }; }
        (slowStop rev)
      ];
    }).activationPackage;
in
{
  rev1 = generation "1";
  rev2 = generation "2";
}
