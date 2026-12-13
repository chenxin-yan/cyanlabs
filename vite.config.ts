import cloudflare from '@cloudflare/oxlint-config/vite-plus';
import { defineConfig } from 'vite-plus';

import { testTask, toolchain } from './vite.shared.ts';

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
    // Oxlint's default severity for correctness is a warning, which exits 0.
    categories: { correctness: 'error' },
    rules: {
      // Keep module loading visible to the workspace dependency checker.
      'no-restricted-imports': [
        'error',
        { paths: ['node:module', 'module'].map(name => ({ name, importNames: ['createRequire'] })) },
      ],
      'no-restricted-properties': ['error', { property: 'createRequire' }],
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
  // Non-emitting checks are fingerprinted, with nothing to restore.
  run: {
    tasks: {
      'check:task': check('vp check && nixfmt --check flake.nix && vp run check:architecture'),
      'check:architecture': check('node tooling/architecture.ts'),
      'check:types:task': check('tsc --noEmit -p tsconfig.json'),
      // The lint fixture test writes and deletes scratch files there.
      'test:task': { ...testTask, cache: { input: [...inputs, '!tooling/.lint-fixture-*/**'], output: [] } },
    },
  },
});
