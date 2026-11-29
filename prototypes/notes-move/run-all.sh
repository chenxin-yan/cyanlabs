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
  # Convergence check (property.mjs): fixed seed, 2000 + 2000 sequences, 8 workers each with its own pg.sh Postgres.
  ./check.sh logs/property.log node property.mjs --managed 2000 --outside 2000 --workers 8 >/dev/null
  echo "property exit=$?" | tee -a "$summary"
  # One negative control per property: each must turn its property red (stops at the first counterexample).
  while read -r property mutant managed outside; do
    NOTES_MOVE_MUTANT=$mutant ./check.sh "logs/negative-property-$property-$mutant.log" env NOTES_MOVE_MUTANT="$mutant" \
      node property.mjs --managed "$managed" --outside "$outside" --workers 8 >/dev/null
    echo "negative property $property $mutant exit=$?" | tee -a "$summary"
  done <<'LIST'
P1 drop-edit 200 0
P2 reserialize 200 0
P3 rewrite-changed 0 400
P4 retarget-unlisted 0 400
P5 no-q60 200 0
LIST
fi
