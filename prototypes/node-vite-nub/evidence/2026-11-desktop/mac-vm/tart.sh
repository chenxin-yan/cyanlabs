#!/bin/bash
# Tart pinned to the owner-approved Nixpkgs revision (Tart is unfree; the host never installs it).
NIXPKGS_ALLOW_UNFREE=1 exec nix run --impure github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41#tart -- "$@"
