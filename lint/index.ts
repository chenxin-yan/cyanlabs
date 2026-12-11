import { definePlugin } from 'vite-plus/lint/plugins';

import { noCommonjs } from './rules/no-commonjs.ts';

export default definePlugin({
  meta: { name: 'cy' },
  rules: { 'no-commonjs': noCommonjs },
});
