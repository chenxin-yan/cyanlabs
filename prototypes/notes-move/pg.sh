#!/usr/bin/env bash
# THROWAWAY: private PostgreSQL for prototypes/notes-move. Unix socket only (listen_addresses=''),
# data under a fresh /tmp/os-notes-move-* directory. No containers. Run inside the pinned nix shell.
#   pg.sh start        -> prints the scratch directory (also the socket directory)
#   pg.sh start fast   -> the same with fsync=off, for property.mjs workers only (durability is not under test there)
#   pg.sh stop <dir>   -> stops that server and removes the directory
set -euo pipefail
case "${1:-}" in
  start)
    dir=$(mktemp -d /tmp/os-notes-move-XXXXXX)
    durable=on; [ "${2:-}" = fast ] && durable=off
    if ! initdb -D "$dir/data" -U postgres --auth=trust -E UTF8 --locale=C >"$dir/initdb.log" 2>&1; then
      cat "$dir/initdb.log" >&2; rm -rf "$dir"; exit 1
    fi
    pg_ctl -D "$dir/data" -l "$dir/postgres.log" -w \
      -o "-c listen_addresses='' -c unix_socket_directories='$dir' -c fsync=$durable -c synchronous_commit=$durable" start >/dev/null
    createdb -h "$dir" -U postgres sync_prototype
    mkdir "$dir/tmp"
    echo "$dir"
    ;;
  stop)
    dir=${2:?scratch directory}
    case "$dir" in /tmp/os-notes-move-*) ;; *) echo "refusing to remove $dir" >&2; exit 2 ;; esac
    if [ -f "$dir/data/postmaster.pid" ]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null; fi
    rm -rf "$dir"
    ;;
  *) echo "usage: pg.sh start | stop <dir>" >&2; exit 2 ;;
esac
