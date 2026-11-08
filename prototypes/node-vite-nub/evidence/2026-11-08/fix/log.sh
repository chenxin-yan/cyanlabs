#!/usr/bin/env bash
# log.sh <log-file> <cmd...>: run one command from the probe root (inside nix develop) and
# write the command, its combined output and `exit N` to <log-file>; prints the exit line.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
out=$1
shift
mkdir -p "$(dirname "$out")"
{ echo "\$ $*"; "$@"; echo "exit $?"; } > "$out" 2>&1
echo "$out: $(tail -1 "$out")"
