# Issue #35 fix pass: what pnpm 12's .bin shim sees when it looks up its helpers (readlink, sed) inside
# a build. The shim's interpreter is `#!/bin/sh`; its run_helper runs `command -p <helper>` (the
# shell's default path, /usr/bin:/bin) when `command -p -v <helper>` finds it, else the helper from
# PATH. Each check runs under the sandbox's /bin/sh and under stdenv's bash. The build always
# succeeds; its log is the evidence.
# Usage: OS_FLAKE=<flake ref> nix build --impure --no-link -L -f shim-helper-probe.nix --argstr nonce <unique>
{ nonce }:
let
  pkgs = (builtins.getFlake (builtins.getEnv "OS_FLAKE")).inputs.nixpkgs.legacyPackages.${builtins.currentSystem};
  probe = pkgs.writeText "shim-helper-probe.sh" ''
    for helper in readlink sed; do
      echo "  $helper: command -p -v -> $(command -p -v $helper || echo 'not found'); command -v -> $(command -v $helper || echo 'not found')"
      if command -p $helper --version </dev/null >/dev/null 2>&1; then r=0; else r=$?; fi
      echo "  $helper: command -p $helper --version -> exit $r"
    done
    echo "  the shim's sed call: $(printf 'a\\b\n' | command -p sed -e 's,\\,/,g' 2>&1; echo "exit $?")"
  '';
in
pkgs.runCommand "os-shim-helper-probe-${nonce}" { } ''
  for shell in /bin/sh ${pkgs.bash}/bin/bash; do
    echo "== $shell: $($shell -c 'echo $BASH_VERSION')"
    $shell ${probe} || true
  done
  ls -l /usr/bin/sed /usr/bin/readlink 2>&1 || true
  touch $out
''
