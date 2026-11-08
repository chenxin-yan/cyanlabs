// Throws from TS source whose emitted JavaScript has different line numbers (types removed),
// so a correct `stack.ts:<line>` in the trace comes from the loader's source map.
import { api } from '@probe/api-client/contract';

if (process.env.PROBE_DISABLE_SOURCE_MAPS) process.setSourceMapsEnabled(false);

interface Shape {
  readonly name: string;
  readonly groups: number;
}

type Pair<A, B> = {
  readonly first: A;
  readonly second: B;
};

export function fail(shape: Shape, pair: Pair<string, number>): never {
  throw new Error(`stack probe ${shape.name} ${pair.first}`);
}

fail({ name: api.identifier, groups: 1 }, { first: 'x', second: 1 });
