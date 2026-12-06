import { defineConfig } from 'vite-plus';

// Inputs of every cached root task: automatic tracking, plus the toolchain (Nix Node/pnpm) and
// dependency identity, which tracking cannot see in the Nix store, minus application build output.
const inputs = [{ auto: true }, 'flake.lock', 'pnpm-lock.yaml', '!apps/api/dist/**', '!apps/cli/.crust/**'];
const check = (command: string) => ({ command, cache: { input: inputs, output: [] } });

export default defineConfig({
  fmt: {
    singleQuote: true,
    printWidth: 120,
    arrowParens: 'avoid',
    sortPackageJson: false,
    // Written by an installer, not here.
    ignorePatterns: ['.github/**'],
  },
  lint: {
    // Listing plugins replaces Oxlint's defaults, so keep them next to import.
    plugins: ['import', 'typescript', 'unicorn', 'oxc'],
    // Oxlint's default severity for correctness is a warning, which exits 0.
    categories: { correctness: 'error' },
    rules: { 'import/no-cycle': ['error', { ignoreTypes: false }] },
  },
  // The tooling tests; each workspace owns its own.
  test: { include: ['tooling/**/*.test.ts'], testTimeout: 30_000 },
  // Vite Task graph (README "Checks"). Workspaces own their tasks in their own vite.config.ts;
  // `pnpm verify` (package.json) runs everything. Non-emitting checks are fingerprinted, with
  // nothing to restore.
  run: {
    tasks: {
      'format:check': check('vp fmt --check && nixfmt --check flake.nix'),
      lint: check('vp lint && node tooling/architecture.ts'),
      typecheck: check('tsc --noEmit -p tsconfig.json'),
      // The lint fixture test writes and deletes scratch files there.
      test: { command: 'vp test run', cache: { input: [...inputs, '!tooling/.lint-fixture-*/**'], output: [] } },
    },
  },
});
