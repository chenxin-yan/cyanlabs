import { defineConfig } from 'vite-plus';

// Workspace-root Oxfmt/Oxlint settings (Vite+ reads these from every package) and the
// root tooling tests. Generated files, evidence and build output are not source formats.
const generated = ['evidence/**', '.sources/**', 'packages/db/migrations/**', '**/build/**', '**/.svelte-kit/**'];

export default defineConfig({
  fmt: {
    singleQuote: true,
    printWidth: 120,
    arrowParens: 'avoid',
    sortPackageJson: false,
    svelte: true,
    ignorePatterns: generated,
  },
  lint: {
    // Listing plugins replaces Oxlint's defaults, so keep them next to import.
    plugins: ['import', 'typescript', 'unicorn', 'oxc'],
    // Oxlint's default severity for correctness is a warning, which exits 0.
    categories: { correctness: 'error' },
    rules: { 'import/no-cycle': ['error', { ignoreTypes: false }] },
    ignorePatterns: generated,
  },
  test: { include: ['tooling/**/*.test.ts'] },
});
