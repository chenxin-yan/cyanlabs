#!/usr/bin/env bash
set -euo pipefail
fixture=src/type-error.ts
component=src/DiagnosticProbe.svelte
test ! -e "$fixture"
test ! -e "$component"
trap 'rm -f "$fixture" "$component"' EXIT
printf '%s\n' 'export const mustFail: number = "intentional diagnostic fixture";' > "$fixture"
if bun run check > check-negative.log 2>&1; then
  echo 'TypeScript error was not rejected' >&2
  exit 1
fi
grep -F 'src/type-error.ts' check-negative.log
grep -F "Type 'string' is not assignable to type 'number'" check-negative.log
rm "$fixture"
printf '%s\n' '<script lang="ts">const wrong: number = "intentional";</script><p>{wrong}</p>' > "$component"
if bun run check > check-svelte-type-negative.log 2>&1; then
  echo 'Svelte script type error was not rejected' >&2
  exit 1
fi
grep -F 'DiagnosticProbe.svelte' check-svelte-type-negative.log
grep -F "Type 'string' is not assignable to type 'number'" check-svelte-type-negative.log
printf '%s\n' '<img src="/probe.png" />' > "$component"
if bun run check > check-a11y-negative.log 2>&1; then
  echo 'Svelte accessibility warning was not rejected' >&2
  exit 1
fi
grep -F 'a11y_missing_attribute' check-a11y-negative.log
printf '%s\n' '<script>const = broken;</script>' > "$component"
if bun run check > check-compiler-negative.log 2>&1; then
  echo 'Svelte syntax error was not rejected' >&2
  exit 1
fi
grep -F 'DiagnosticProbe.svelte' check-compiler-negative.log
rm "$component"
trap - EXIT
bun run check
