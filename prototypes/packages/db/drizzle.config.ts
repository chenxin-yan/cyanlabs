import { defineConfig } from "drizzle-kit";

// Deliberately root-relative: the workspace command changes to the probe root.
export default defineConfig({
  dialect: "postgresql",
  schema: ["./packages/counter/src/schema.ts", "./packages/auxiliary/src/schema.ts"],
  out: "./packages/db/migrations",
});
