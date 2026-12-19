{ pkgs, shared }:
let
  toolchain = (builtins.fromTOML (builtins.readFile ../rust-toolchain.toml)).toolchain;
in
assert pkgs.lib.assertMsg (pkgs.rustc.version == toolchain.channel)
  "Schwa: nixpkgs provides Rust ${pkgs.rustc.version}, but rust-toolchain.toml pins ${toolchain.channel}. Update the pins together.";
pkgs.mkShell {
  inputsFrom = [ shared ];
  packages = [
    pkgs.cargo
    pkgs.rustc
    pkgs.clippy
    pkgs.rustfmt
  ]
  ++ pkgs.lib.optional pkgs.stdenv.hostPlatform.isDarwin pkgs.libiconv;
}
