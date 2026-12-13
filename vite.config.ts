import cloudflare from '@cloudflare/oxlint-config/vite-plus';
import { defineConfig } from 'vite-plus';

import { packageTests, testTask, toolchain } from './vite.shared.ts';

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
    ignorePatterns: ['.github/**'],
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: cloudflare.ignorePatterns,
    options: { typeAware: true, typeCheck: true, reportUnusedDisableDirectives: 'error' },
    // Listing plugins replaces Oxlint's defaults, so keep them next to import.
    plugins: ['import', 'typescript', 'unicorn', 'oxc'],
    // Vitest requires parameter destructuring even when a fixture has no dependencies.
    overrides: [
      { files: ['**/*.test.ts'], rules: { 'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }] } },
    ],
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
      'vitest/valid-expect': ['error', { maxArgs: 2 }],
    },
  },
  test: packageTests,
  // Non-emitting checks are fingerprinted, with nothing to restore.
  run: {
    tasks: {
      'check:task': check('vp check && nixfmt --check flake.nix && vp run check:architecture'),
      'check:architecture': check('node lint/src/architecture.ts'),
      'check:types:task': check('tsc --noEmit -p tsconfig.json'),
      'test:task': testTask,
    },
  },
});
