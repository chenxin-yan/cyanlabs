import { defineConfig } from 'knip/config';

import cy from './labs/cy/knip.ts';

export default defineConfig({
  treatConfigHintsAsErrors: true,
  ignoreBinaries: ['nixfmt'],
  workspaces: { ...cy },
});
