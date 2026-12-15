#!/usr/bin/env bash
set -euo pipefail
umask 077

die() { echo "$*" >&2; exit 1; }
[[ $# == 2 && $EUID != 0 ]] || die 'As a regular user: drill.sh init PARENT | start|load|rows|stop|clean DIR'

# Never inherit a service, host address, database or startup options from libpq.
pg() { env -i PATH="$PATH" HOME="$dir" PGPASSFILE="$dir/no-password" "$@"; }

dir=$2
[[ $dir =~ ^/[a-zA-Z0-9_./-]+$ && -d $dir && $(realpath -e -- "$dir") == "$dir" ]] || die 'Need a short canonical absolute directory'
[[ $(pg pg_ctl --version) == 'pg_ctl (PostgreSQL) 18.'* ]] || die 'Need PostgreSQL 18 on PATH'

if [[ $1 == init ]]; then
  ((${#dir} <= 65)) || die 'Use a shorter parent for the Unix socket'
  dir=$(mktemp -d "$dir/cy-durability.XXXXXXXX")
  echo "Trial directory: $dir"
  printf '%s\n' "$dir" > "$dir/owner"
  pg pg_test_fsync -f "$dir/fsync.out"
  pg initdb -D "$dir/data" --auth-local=peer --auth-host=reject --no-locale -E UTF8 --no-instructions
  sync "$dir/owner" "$dir" "${dir%/*}"
  exit 0
fi

trial=${dir##*/}
[[ $trial =~ ^cy-durability\.[a-zA-Z0-9]{8}$ && -O $dir && $(stat -c %a "$dir") == 700 &&
   -f $dir/owner && ! -L $dir/owner && $(<"$dir/owner") == "$dir" &&
   -O $dir/data && ! -L $dir/data && $(<"$dir/data/PG_VERSION") == 18 && ! -L $dir/server.log ]] || die 'Not a private drill cluster'

sql() { pg psql -XwqAt -v ON_ERROR_STOP=1 -h "$dir" -d postgres -c "$1"; }
case $1 in
  start)
    pg pg_ctl -D "$dir/data" -l "$dir/server.log" -w start \
      -o "-h '' -k $dir -c fsync=on -c synchronous_commit=on -c full_page_writes=on"
    sql 'SHOW fsync; SHOW synchronous_commit; SHOW full_page_writes; SHOW wal_sync_method; SELECT pg_is_in_recovery()'
    ;;
  load)
    sql 'CREATE TABLE commits (id bigint PRIMARY KEY)'
    for ((id=1; id<=1000000; id++)); do
      # A successful psql exit includes the implicit COMMIT, unlike an in-flight RETURNING row.
      sql "INSERT INTO commits VALUES ($id)"
      printf '%s:%d\n' "$trial" "$id"
      # Keep at most one commit in flight across the two machines.
      IFS= read -r receipt && [[ $receipt == "$trial:$id" ]] || die 'Missing or invalid witness receipt'
    done
    die 'Write limit reached without a cut; trial incomplete'
    ;;
  rows) sql "SELECT '$trial:' || id FROM commits ORDER BY id" ;;
  stop)
    [[ $(sql 'SHOW data_directory') == "$dir/data" ]] || die 'Wrong cluster'
    pg pg_ctl -D "$dir/data" -w stop
    ;;
  clean)
    [[ ! -e $dir/data/postmaster.pid ]] || die 'Stop the private cluster first'
    rm -r --one-file-system -- "$dir/data"
    rm -f -- "$dir/server.log" "$dir/owner"
    rmdir -- "$dir"
    ;;
  *) die 'Expected init, start, load, rows, stop or clean' ;;
esac
