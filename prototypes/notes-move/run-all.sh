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
  ./check.sh logs/property-seed-20261129.log node property.mjs --seed 20261129 --managed 1000 --outside 1000 --workers 8 >/dev/null
  echo "property seed 20261129 exit=$?" | tee -a "$summary"
  # Review B1 (a3.4) as a property replay: green here, red with the P6 mutant below and against 7fdf8b7 (logs-red-4).
  ./check.sh logs/property-replay-a3.4.log node property.mjs --replay outside 0 34065 logs-red-4/property-P6-a3.4.json >/dev/null
  echo "property replay a3.4 exit=$?" | tee -a "$summary"
  # The two counterexamples the extended generator found at a128471 (logs-red-4): F1 fixed in links.mjs, F2 by the P4 refinement.
  # Re-issued in logs-red-5 with each retarget position clamped to the index position at that step (fourth review N3).
  ./check.sh logs/property-replay-F1.log node property.mjs --replay outside 541 34065 logs-red-5/property-F1-swap-listing-clamped.json >/dev/null
  echo "property replay F1 exit=$?" | tee -a "$summary"
  ./check.sh logs/property-replay-F2.log node property.mjs --replay outside 705 20261129 logs-red-5/property-F2-spelling-rule-clamped.json >/dev/null
  echo "property replay F2 exit=$?" | tee -a "$summary"
  NOTES_MOVE_MUTANT=rule2-revision ./check.sh logs/negative-property-P6-rule2-revision-replay-a3.4.log env NOTES_MOVE_MUTANT=rule2-revision \
    node property.mjs --replay outside 0 34065 logs-red-4/property-P6-a3.4.json >/dev/null
  echo "negative property P6 rule2-revision replay a3.4 exit=$?" | tee -a "$summary"
  # Fourth review N1: the wrong rewrite also resolves the claiming suggestion. P6 without the still-pending filter is red
  # under the P6 mutant; the ed9b056 P6 was not (logs-red-5).
  ./check.sh logs/property-replay-P6-resolved.log node property.mjs --replay outside 0 34065 logs-red-5/property-P6-resolved.json >/dev/null
  echo "property replay P6-resolved exit=$?" | tee -a "$summary"
  NOTES_MOVE_MUTANT=rule2-revision ./check.sh logs/negative-property-P6-rule2-revision-replay-P6-resolved.log env NOTES_MOVE_MUTANT=rule2-revision \
    node property.mjs --replay outside 0 34065 logs-red-5/property-P6-resolved.json >/dev/null
  echo "negative property P6 rule2-revision replay P6-resolved exit=$?" | tee -a "$summary"
  # Fourth review B1 (x4a2) as a property replay: green here, red with the P8 mutant and against ed9b056 (logs-red-5).
  ./check.sh logs/property-replay-x4a2.log node property.mjs --replay outside 0 34065 logs-red-5/property-P8-x4a2.json >/dev/null
  echo "property replay x4a2 exit=$?" | tee -a "$summary"
  NOTES_MOVE_MUTANT=unbound-pairings ./check.sh logs/negative-property-P8-unbound-pairings-replay-x4a2.log env NOTES_MOVE_MUTANT=unbound-pairings \
    node property.mjs --replay outside 0 34065 logs-red-5/property-P8-x4a2.json >/dev/null
  echo "negative property P8 unbound-pairings replay x4a2 exit=$?" | tee -a "$summary"
  # Review L8: a foreign /tmp/os-notes-move-* directory does not fail the property run; pg.sh removes its directory when initdb fails.
  ./check.sh logs/property-foreign-directory.log bash -c 'foreign=$(mktemp -d /tmp/os-notes-move-foreign-XXXXXX); node property.mjs --managed 16 --outside 0 --workers 2; status=$?; rmdir "$foreign"; echo "foreign directory $foreign removed"; exit $status' >/dev/null
  echo "property with a foreign directory exit=$?" | tee -a "$summary"
  ./check.sh logs/pg-initdb-failure.log bash -c 'stub=$(mktemp -d /tmp/notes-move-initdb-stub-XXXXXX); printf "#!/bin/sh\necho stub initdb fails >&2\nexit 1\n" > "$stub/initdb"; chmod +x "$stub/initdb"; before=$(ls -d /tmp/os-notes-move-* 2>/dev/null); PATH="$stub:$PATH" ./pg.sh start; echo "pg.sh start exit $?"; added=$(comm -13 <(echo "$before") <(ls -d /tmp/os-notes-move-* 2>/dev/null)); echo "directories left by pg.sh: ${added:-none}"; [ -n "$added" ] && rm -rf $added; rm -rf "$stub"; [ -z "$added" ]' >/dev/null
  echo "pg.sh initdb failure exit=$?" | tee -a "$summary"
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
P6 rule2-revision 0 400
P7 ignore-pins 200 0
P8 unbound-pairings 0 2000
LIST
fi
