#!/usr/bin/env bash
# Run one command against a disposable Postgres cluster (Nix postgresql_18): data in a
# temp dir, 127.0.0.1 on a random port, trust auth, removed on exit. Never a real database.
set -euo pipefail
scratch=$(mktemp -d "${TMPDIR:-/tmp}/os-probe-pg.XXXXXX")
cleanup() {
  pg_ctl -D "$scratch/data" -m fast -w stop >/dev/null 2>&1 || true
  rm -rf "$scratch"
}
trap cleanup EXIT
port=$(node -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
initdb -D "$scratch/data" -U postgres --auth=trust --no-sync -E UTF8 --locale=C >/dev/null
pg_ctl -D "$scratch/data" -l "$scratch/server.log" -w \
  -o "-c listen_addresses=127.0.0.1 -c port=$port -c unix_socket_directories=$scratch -c fsync=off" start >/dev/null
createdb -h 127.0.0.1 -p "$port" -U postgres os_stack_probe
export PROBE_DATABASE_URL="postgres://postgres@127.0.0.1:$port/os_stack_probe"
echo "with-postgres: $(postgres --version) on 127.0.0.1:$port ($scratch)" >&2
"$@"
