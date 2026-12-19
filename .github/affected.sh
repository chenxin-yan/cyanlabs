#!/usr/bin/env bash
set -euo pipefail

# Only registered names become outputs. Paths (including deleted files) are NUL-delimited data.
paths=()
root=none
js=none
all=false
while IFS= read -r -d '' path; do
  # Only Markdown at the repo or lab root or in their docs trees is documentation.
  if [[ $path =~ ^(labs/[^/]+/)?(docs/.*|[^/]+)\.md$ ]]; then
    if [[ $root == none ]]; then root=docs; fi
    continue
  fi
  case "$path" in
    labs/*/*|.github/workflows/ci-*.yml) paths+=("$path") ;;
    package.json|pnpm-*|*.ts|tsconfig*.json|flake.nix|flake.lock|.envrc|.github/actions/setup/*)
      root=full; js=deps ;;
    *) root=full; js=deps; all=true ;; # Unknown shared inputs may affect every lab.
  esac
done

outputs=()
for spec in "$@"; do
  lab=${spec#*:}
  case "$spec" in
    js:*) affected=false; if [[ $root == full ]]; then affected=true; fi ;;
    native:*) affected=$all ;;
    *) exit 1 ;;
  esac
  for path in "${paths[@]}"; do
    case "$path" in
      labs/"$lab"/package.json|labs/"$lab"/*/package.json)
        affected=true
        if [[ $spec == js:* ]]; then js=deps; fi ;;
      labs/"$lab"/*|.github/workflows/ci-"$lab".yml) affected=true ;;
    esac
  done
  if [[ $spec == js:* && $affected == true && $js == none ]]; then js=code; fi
  outputs+=("$lab=$affected")
done

printf '%s\n' "root=$root" "js=$js" "${outputs[@]}"
