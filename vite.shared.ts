// What every cached task fingerprints besides the files it reads: the toolchain (Nix's Node and
// pnpm) and the dependency versions, which automatic tracking cannot see in the Nix store.
export const toolchain = [
  { auto: true },
  { pattern: 'flake.nix', base: 'workspace' },
  { pattern: 'flake.lock', base: 'workspace' },
  { pattern: 'pnpm-lock.yaml', base: 'workspace' },
  { pattern: 'pnpm-workspace.yaml', base: 'workspace' },
] as const;

export const packageTests = { include: ['test/{unit,runtime}/**/*.test.ts'], testTimeout: 20_000 };

// Process tests must run against real artifacts. Only deterministic suites opt into caching.
export const testTask = { command: 'vp test run', cache: false };
