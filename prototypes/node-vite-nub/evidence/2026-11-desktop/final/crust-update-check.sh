#!/usr/bin/env bash
# Issue #35 final pass (Q50): does the locked Crust build tool (0.5.6) honour an update-check switch?
# Crust's current docs (crustjs.com/docs/modules/extensions/update-notifier) say the notifier skips the
# check when CI or NO_UPDATE_NOTIFIER is set or stderr is not a TTY. This reads the notifier the
# embedded bundle registers (the notice fires only after a completed `crust build` or `publish`).
# Run from the probe dir of a checkout with node_modules.
set -euo pipefail
bin=$(ls node_modules/.pnpm/@crustjs+crust-linux-x64@*/node_modules/@crustjs/crust-linux-x64/bin/crust-bun-linux-x64)
echo "embedded bundle: $bin"
echo "== the crust command and its extensions:"
strings "$bin" | grep -o 'new et("crust",{description:me.description}).extend([^;]*'
echo "== start of the notifier's post-run hook (no environment check before the cache read and fetch):"
strings "$bin" | grep -o 'return e.postRun(async(d,f)=>{if(f.status!=="completed")return;.\{0,300\}'
echo "== occurrences of NO_UPDATE_NOTIFIER in the bundle: $(strings "$bin" | grep -c NO_UPDATE_NOTIFIER || true)"
echo "== occurrences of process.env.CI in the bundle: $(strings "$bin" | grep -c 'process\.env\.CI\b' || true)"
