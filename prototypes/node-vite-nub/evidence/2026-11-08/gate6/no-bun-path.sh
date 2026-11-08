# Source me: drop every PATH entry that holds a `bun`, so crust must use its embedded Bun.
PATH=$(printf %s "$PATH" | tr : '\n' | while read -r d; do [ -e "$d/bun" ] || printf '%s\n' "$d"; done | paste -sd: -)
export PATH
