import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";

assert(process.env.PROBE_EFFECT_LOG, "set a disposable side-effect trace path");
appendFileSync(process.env.PROBE_EFFECT_LOG, "executed\n");
