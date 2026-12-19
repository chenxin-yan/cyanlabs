{ pkgs, shared }:
pkgs.mkShell {
  inputsFrom = [ shared ];
  packages = [
    pkgs.postgresql_18
    pkgs.restic
  ];
}
