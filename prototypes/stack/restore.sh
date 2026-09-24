#!/usr/bin/env bash
set -euo pipefail
container=os-stack-compatibility-pg
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

docker exec "$container" pg_dump -U postgres -Fc os_stack_probe > "$scratch/probe.dump"
docker exec "$container" createdb -U postgres os_stack_restore
docker exec -i "$container" pg_restore -U postgres --exit-on-error -d os_stack_restore < "$scratch/probe.dump"
for db in os_stack_probe os_stack_restore; do
  docker exec "$container" psql -X -U postgres -d "$db" -v ON_ERROR_STOP=1 -Atc \
    'select row_to_json(r) from probe_records r order by id; select row_to_json(m) from drizzle.__drizzle_migrations m order by id;' > "$scratch/$db.json"
done
cmp "$scratch/os_stack_probe.json" "$scratch/os_stack_restore.json"
docker exec "$container" dropdb -U postgres os_stack_restore
echo POSTGRES_DUMP_RESTORE_ROWS_AND_MIGRATION_HISTORY_OK
