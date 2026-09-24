import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/unstable/httpapi";

const Value = Schema.Struct({ value: Schema.Number });
const Snapshot = Schema.Struct({ ...Value.fields, owner: Schema.String });
export const api = HttpApi.make("probe").add(
  HttpApiGroup.make("counter").add(
    HttpApiEndpoint.get("get", "/value", { success: Snapshot }),
    HttpApiEndpoint.post("set", "/value", { payload: Value, success: Snapshot }),
  ),
);
