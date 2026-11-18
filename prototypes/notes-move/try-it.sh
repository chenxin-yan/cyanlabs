#!/usr/bin/env bash
# THROWAWAY: one command to try safe Notes move + link repair (issue 34) in a terminal.
# Starts a private unix-socket Postgres under /tmp/os-notes-move-*, seeds a small sample vault,
# runs the loop, and removes everything on exit. No containers, no real notes.
set -euo pipefail
cd "$(dirname "$0")"
pin=github:NixOS/nixpkgs/f9a75f41be3a74eab55d3a7679d34ad6cc0da977
if [ -z "${NOTES_MOVE_IN_SHELL:-}" ]; then
  exec nix shell "$pin#nodejs_26" "$pin#postgresql_18" -c env NOTES_MOVE_IN_SHELL=1 "$0" "$@"
fi
dir=$(./pg.sh start)
trap './pg.sh stop "$dir"' EXIT
SYNC_PROTOTYPE_PGHOST=$dir TMPDIR=$dir/tmp node try-it.mjs
