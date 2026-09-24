import assert from "node:assert/strict";
import * as PgClient from "@effect/sql-pg/PgClient";
import { Redacted } from "effect";

export const url = process.env.PROBE_DATABASE_URL;
assert(url, "PROBE_DATABASE_URL must point to the disposable probe container");
const parsed = new URL(url);
assert(
  parsed.hostname === "127.0.0.1" && parsed.pathname === "/os_stack_probe",
  "Only the local disposable os_stack_probe database is allowed",
);
export const database = PgClient.layer({
  url: Redacted.make(url),
  applicationName: "os-stack-probe",
  maxConnections: 1,
});
