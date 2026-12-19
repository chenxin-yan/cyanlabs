// What every cached task fingerprints besides the files it reads: the toolchain (Nix's Node and
// pnpm) and the dependency versions, which automatic tracking cannot see in the Nix store.
export const toolchain = [
  { auto: true },
  { pattern: 'flake.nix', base: 'workspace' },
  { pattern: 'flake.lock', base: 'workspace' },
  { pattern: 'pnpm-lock.yaml', base: 'workspace' },
  { pattern: 'pnpm-workspace.yaml', base: 'workspace' },
] as const;
