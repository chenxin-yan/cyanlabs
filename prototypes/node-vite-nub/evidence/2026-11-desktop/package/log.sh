#!/usr/bin/env bash
# Usage: log.sh <log file> <command>
# Runs <command> with bash -o pipefail -c in the current directory, so a pipeline's status is its
# failing command's, not the last filter's. The log starts with the exact command and ends with
# `exit <status>`. Plain bash 3.2 compatible (macOS host).
log=$1
shift
{ echo "\$ $*"; echo "# cwd: $PWD; host: $(uname -srm); utc: $(date -u +%Y-%m-%dT%H:%M:%SZ); bash -o pipefail"; } >"$log"
status=0
bash -o pipefail -c "$*" >>"$log" 2>&1 || status=$?
# Keep `exit N` on its own line when the output lacks a trailing newline.
[ -n "$(tail -c 1 "$log")" ] && echo >>"$log"
echo "exit $status" >>"$log"
exit "$status"
