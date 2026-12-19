#!/usr/bin/env bash
set -euo pipefail

# git diff --no-renames --name-status -z gives one status and one path per change.
changed=()
root=none
js=false
check_shells=false
all=false
while IFS= read -r -d '' status; do
  IFS= read -r -d '' path
  case "$path" in
    flake.nix|flake.lock|labs/*/nix/dev-shell.nix|labs/*/rust-toolchain.toml)
      check_shells=true ;;
  esac
  # Only Markdown at the repo or lab root or in their docs trees is documentation.
  if [[ $path =~ ^(labs/[^/]+/)?(docs/.*|[^/]+)\.md$ ]]; then
    if [[ $root == none ]]; then root=docs; fi
    continue
  fi
  case "$path" in
    labs/*/*|.github/workflows/ci-*.yml)
      for spec in "$@"; do
        lab=${spec#*:}
        if [[ $path == labs/"$lab"/* || $path == .github/workflows/ci-"$lab".yml ]]; then
          changed+=("$lab")
          # A native lab can also expose optional commands to the JS workspace.
          if [[ $path == labs/"$lab"/package.json || $path == labs/"$lab"/vite.config.ts ]]; then
            js=true
          fi
          continue 2
        fi
      done
      # A lab and its registration can be removed in the same change.
      if [[ $status != D ]]; then
        printf 'No registered lab owns %q. Register it in .github/workflows/ci.yml.\n' "$path" >&2
        exit 1
      fi ;;
    package.json|pnpm-*|*.ts|tsconfig*.json|flake.nix|flake.lock|.envrc|.github/actions/setup/*)
      root=full; js=true ;;
    *) root=full; js=true; all=true ;; # Unknown shared inputs may affect every lab.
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
  for name in "${changed[@]}"; do
    if [[ $name == "$lab" ]]; then affected=true; break; fi
  done
  if [[ $spec == js:* && $affected == true ]]; then js=true; fi
  outputs+=("$lab=$affected")
done

printf '%s\n' "root=$root" "js=$js" "check_shells=$check_shells" "${outputs[@]}"
