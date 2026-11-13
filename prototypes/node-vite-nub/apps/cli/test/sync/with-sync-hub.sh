#!/usr/bin/env bash
# Usage: with-sync-hub.sh <command...>
# Runs one command next to the Sync prototype's scratch hub database, started as hub-commit.md
# documents it (pinned digest, no network, tmpfs storage, throwaway label) with Podman, then
# stops and removes that one container. It never lists, stops or removes any other container.
set -euo pipefail
name=os-sync-commit-prototype
image=docker.io/library/postgres@sha256:4aabea78cf39b90e834caf3af7d602a18565f6fe2508705c8d01aa63245c2e20
if podman container exists "$name"; then
  echo "with-sync-hub: a container named $name already exists (label os.sync-safety='$(podman inspect "$name" --format '{{index .Config.Labels "os.sync-safety"}}')'); refusing" >&2
  exit 1
fi
podman run -d --pull=never --name "$name" --label os.sync-safety=throwaway --network none \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=sync_prototype --tmpfs /var/lib/postgresql "$image" >/dev/null
cleanup() {
  podman rm -f "$name" >/dev/null
  echo "with-sync-hub: removed $name; podman ps -a --filter label=os.sync-safety=throwaway:"
  podman ps -a --filter label=os.sync-safety=throwaway
}
trap cleanup EXIT
# The image's entrypoint starts Postgres twice (initialization, then the real server).
for _ in $(seq 120); do
  [ "$(podman logs "$name" 2>&1 | grep -c 'database system is ready to accept connections')" -ge 2 ] && break
  sleep 0.5
done
podman exec "$name" psql -U postgres -d sync_prototype -qAtc 'SELECT version()' >&2
echo "with-sync-hub: $(podman --version), image $image" >&2
SYNC_PROTOTYPE_CONTAINER_CLI=podman "$@"
