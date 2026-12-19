import { defineConfig } from 'vite-plus';

// Cargo owns incremental builds. Keep these opt-in, outside the recursive JS :task groups.
const cargo = (args: string) => ({ command: `cargo ${args}`, cache: false });

export default defineConfig({
  run: {
    tasks: {
      dev: cargo('run --locked'),
      build: cargo('build --locked --workspace'),
      test: cargo('test --locked --workspace'),
      check: { command: [], dependsOn: ['format', 'lint'], cache: false },
      'check:types': cargo('check --locked --workspace'),
      lint: cargo('clippy --locked --workspace --all-targets -- -D warnings'),
      format: cargo('fmt --all -- --check'),
      'format:fix': cargo('fmt --all'),
    },
  },
});
