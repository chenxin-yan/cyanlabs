import { afterEach, expect, it } from "@effect/vitest";
import { Clock, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

let released = false;
afterEach(() => {
  expect(released).toBe(true);
});

it.effect("scoped clock test runs its finalizer before returning to Vitest", () =>
  Effect.gen(function* () {
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        released = true;
      }),
    );
    const timer = yield* Effect.sleep("1 second").pipe(Effect.as("done"), Effect.forkChild);
    yield* TestClock.adjust("1 second");
    expect(yield* Fiber.join(timer)).toBe("done");
    expect(yield* Clock.currentTimeMillis).toBe(1000);
    expect(released).toBe(false);
  }),
);
