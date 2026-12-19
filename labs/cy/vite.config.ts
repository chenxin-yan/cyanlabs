import { defineConfig } from 'vite-plus';

import { toolchain } from '../../vite.shared.ts';
import { packageTests, testTask } from './vite.shared.ts';

const inputs = [...toolchain, '!apps/api/dist/**', '!apps/cli/.crust/**'];

export default defineConfig({
  test: packageTests,
  run: {
    tasks: {
      'test:task': testTask,
      'check:extra:task': {
        command: 'vp run check:effect --severity error',
        dependsOn: ['check:tests', 'format:task'],
        cache: false,
      },
      'format:task': {
        command: "sh -c 'nixfmt --check nix/*.nix'",
        cache: { input: inputs, output: [] },
      },
      'format:fix:task': {
        command: "sh -c 'nixfmt nix/*.nix'",
        cache: false,
      },
      'check:types:task': {
        command: 'tsc --noEmit -p tsconfig.json',
        cache: { input: inputs, output: [] },
      },
    },
  },
});
