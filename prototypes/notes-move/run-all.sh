#!/usr/bin/env bash
# THROWAWAY: run every scenario group and negative control against a private Postgres, logging each
# command and its own exit status. Usage (from this directory):
#   nix shell github:NixOS/nixpkgs/f9a75f41be3a74eab55d3a7679d34ad6cc0da977#{nodejs_26,postgresql_18} -c ./run-all.sh [group...]
set -uo pipefail
cd "$(dirname "$0")"
mkdir -p logs
dir=$(./pg.sh start)
trap './pg.sh stop "$dir"' EXIT
export SYNC_PROTOTYPE_PGHOST=$dir TMPDIR=$dir/tmp
groups=("$@")
[ ${#groups[@]} -gt 0 ] || mapfile -t groups < <(node scenarios.mjs --list)
summary=logs/summary.txt
: >"$summary"
{ echo "# $(date -u +%FT%TZ) $(node --version) $(postgres --version) $(uname -sr)"; } | tee -a "$summary"
for g in "${groups[@]}"; do
  ./check.sh "logs/$g.log" node scenarios.mjs "$g" >/dev/null
  echo "group $g exit=$?" | tee -a "$summary"
done
if [ $# -eq 0 ]; then
  while read -r mutant g; do
    NOTES_MOVE_MUTANT=$mutant ./check.sh "logs/negative-$mutant-$g.log" env NOTES_MOVE_MUTANT="$mutant" node scenarios.mjs "$g" >/dev/null
    echo "negative $mutant on $g exit=$?" | tee -a "$summary"
  done <<'LIST'
no-position race-duplicate-name
no-revision race-affected-note-edited
no-position,no-revision race-affected-note-edited
sequence crash-move
text-replace byte-preservation
text-replace bystander-switch
reserialize byte-preservation
reserialize metadata-links
LIST
fi
