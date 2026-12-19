import { defineConfig } from 'vite-plus';

import { toolchain } from '../../vite.shared.ts';

const inputs = [...toolchain, '!apps/api/dist/**', '!apps/cli/.crust/**'];

export default defineConfig({
  run: {
    tasks: {
      'check:extra:task': {
        command: "sh -c 'nixfmt --check nix/*.nix'",
        dependsOn: ['check:architecture'],
        cache: { input: inputs, output: [] },
      },
      'check:types:task': {
        command: 'tsc --noEmit -p tsconfig.json',
        cache: { input: inputs, output: [] },
      },
    },
  },
});
