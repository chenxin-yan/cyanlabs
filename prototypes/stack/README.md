# SQL, API and CLI compatibility fixture

Part of the [combined disposable probe](../README.md). Exact versions and the active lockfile live at the probe root; earlier standalone locks are archived under `../evidence/`.

The synthetic API and Crust CLI consume `@os/api-client`, the same source-exported Effect HttpApi client/contract used by the web fixture. The API is diagnostic per-cookie in-memory state, not an implemented OS Module. SQL is exercised separately through Drizzle's native Effect Postgres driver and the same installed Effect copy.

From this directory:

```sh
bun run typecheck
bun test runtime
bun run test:portable
bash restore.sh
```

The runtime SQL checks require `PROBE_DATABASE_URL` with host `127.0.0.1` and database `os_stack_probe`; they reject a different target. Use only the disposable container. `restore.sh` expects container name `os-stack-compatibility-pg` and creates/removes a separate restore database there. See the root README for the tested image and complete verification command.

Coverage: parameterized SQL; null/date/JSON/array codecs and Effect Schema; transaction rollback; repeat migration history; migration failure/nonzero release guard; query cancellation and connection cleanup; dump/restore of rows and history; typed CLI/API calls; invalid input; inert help and skill generation; stdout/stderr separation; SIGINT finalizers; one physical Effect identity across integrations.

`bun run build` produces a Bun-targeted CLI bundle in `dist/` and dedicated skill artifacts in `.crust/artifacts/skills/`. The root cache probe copies the CLI bundle outside node_modules and verifies that help works without acquiring resources. It is a Bun-dependent JS release artifact, not a standalone native executable or verified Nix package.

This SQL test owns its original `migrations/` fixture. The separate root-invoked `@os/db` schema-collection test demonstrates multiple Module-owned schemas in one generated history; it is not a second production migration engine. No real OS data, cloud account or credential is used.
