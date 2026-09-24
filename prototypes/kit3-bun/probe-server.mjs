import assert from "node:assert/strict";

assert(process.versions.bun, "The application must run on Bun, not Node");
process.on("sveltekit:shutdown", (reason) => console.log("DRAINED_" + reason));
await import("./build/index.js");
