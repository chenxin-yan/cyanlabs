import cloudflare from '@cloudflare/oxlint-config/vite-plus';
import { defineConfig } from 'vite-plus';

import { toolchain } from './tooling/task-inputs.ts';

// The root checks read the whole repository, but never application build output.
const inputs = [...toolchain, '!apps/api/dist/**', '!apps/cli/.crust/**'];
const check = (command: string) => ({ command, cache: { input: inputs, output: [] } });

export default defineConfig({
  fmt: {
    singleQuote: true,
    printWidth: 120,
    arrowParens: 'avoid',
    sortImports: true,
    sortPackageJson: false,
    // Written by an installer, not here.
    ignorePatterns: ['.github/**'],
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: cloudflare.ignorePatterns,
    options: { typeAware: true, typeCheck: true, reportUnusedDisableDirectives: 'error' },
    // Listing plugins replaces Oxlint's defaults, so keep them next to import.
    plugins: ['import', 'typescript', 'unicorn', 'oxc'],
    jsPlugins: ['./lint/index.ts'],
    overrides: [{ files: ['apps/*/src/**', 'packages/*/src/**'], rules: { 'cy/no-commonjs': 'error' } }],
    // Oxlint's default severity for correctness is a warning, which exits 0.
    categories: { correctness: 'error' },
    rules: {
      'import/no-cycle': ['error', { ignoreTypes: false }],
      'typescript/consistent-type-exports': 'error',
      'typescript/no-deprecated': 'error',
      'typescript/prefer-optional-chain': 'error',
      // Vitest accepts a failure message as the second argument.
      'vitest/valid-expect': ['error', { maxArgs: 2 }],
    },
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
      // Without an explicit LSP config, diagnostics skips every file and exits successfully.
      'check:effect': {
        command: 'effect-tsgo diagnostics --project tsconfig.json --lspconfig {} --format text',
        cache: false,
      },
      // The lint fixture test writes and deletes scratch files there.
      test: { command: 'vp test run', cache: { input: [...inputs, '!tooling/.lint-fixture-*/**'], output: [] } },
    },
  },
});
