#!/usr/bin/env bash
# THROWAWAY logging wrapper: check.sh <log> <command...>
# Records the command, its output and the tested command's OWN exit status (PIPESTATUS[0]).
set -o pipefail
log=${1:?log file}; shift
printf '\n$ %s\n' "$*" | tee -a "$log"
"$@" 2>&1 | tee -a "$log"
status=${PIPESTATUS[0]}
printf '[exit %s] %s\n' "$status" "$*" | tee -a "$log"
exit "$status"
