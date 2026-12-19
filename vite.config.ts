import cloudflare from '@cloudflare/oxlint-config/vite-plus';
import { defineConfig } from 'vite-plus';

import { importRestrictions } from './labs/cy/vite.shared.ts';
import { toolchain } from './vite.shared.ts';

const paths = ['node:module', 'module'].map(name => ({ name, importNames: ['createRequire'] }));

// The root checks read the whole repository, but never application build output.
const inputs = [...toolchain, '!**/dist/**', '!**/.crust/**'];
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
    overrides: [
      // Vite+ applies lint overrides from the root, even when run inside a lab.
      ...importRestrictions.map(({ files, patterns }) => ({
        files,
        rules: { 'no-restricted-imports': ['error', { paths, patterns }] satisfies ['error', object] },
      })),
      // Vitest requires parameter destructuring even when a fixture has no dependencies.
      { files: ['**/*.test.ts'], rules: { 'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }] } },
    ],
    // Oxlint's default severity for correctness is a warning, which exits 0.
    categories: { correctness: 'error' },
    rules: {
      'no-restricted-imports': ['error', { paths }],
      'no-restricted-properties': ['error', { property: 'createRequire' }],
      'import/no-cycle': ['error', { ignoreTypes: false }],
      'typescript/consistent-type-exports': 'error',
      'typescript/no-deprecated': 'error',
      'typescript/prefer-optional-chain': 'error',
      'vitest/valid-expect': ['error', { maxArgs: 2 }],
    },
  },
  // Non-emitting checks are fingerprinted, with nothing to restore.
  run: {
    tasks: {
      'check:task': check('vp check && nixfmt --check flake.nix && vp run -r check:extra:task'),
      'check:types:task': check('tsc --noEmit -p tsconfig.json'),
    },
  },
});
