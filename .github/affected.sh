#!/usr/bin/env bash
set -euo pipefail

# Read the whole diff, including deletions. Paths are data, never workflow outputs.
mapfile -d '' -t paths
for lab in "$@"; do
  affected=false
  for path in "${paths[@]}"; do
    case "$path" in
      README.md|AGENTS.md|docs/*|.vscode/*) continue ;;
      labs/"$lab"/README.md|labs/"$lab"/AGENTS.md|labs/"$lab"/GLOSSARY.md|labs/"$lab"/docs/*) continue ;;
      labs/"$lab"/*|.github/workflows/ci-"$lab".yml) affected=true ;;
      labs/*/*|.github/workflows/ci-*.yml) continue ;;
      *) affected=true ;; # Unknown shared inputs may affect every build.
    esac
    break
  done
  printf '%s=%s\n' "$lab" "$affected"
done
