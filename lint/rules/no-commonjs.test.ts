import { RuleTester } from 'vite-plus/lint/plugins-dev';
import { describe, it } from 'vite-plus/test';

import { noCommonjs } from './no-commonjs.ts';

RuleTester.describe = describe;
RuleTester.it = it;
const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('no-commonjs', noCommonjs, {
  valid: ['import { release } from "@cyanlabs/core";', 'void import("@cyanlabs/core");'],
  invalid: [
    'const tasks = require("@cyanlabs/tasks");',
    'import tasks = require("@cyanlabs/tasks");',
    'import { createRequire } from "node:module";',
    'import { createRequire as load } from "node:module";',
    'import * as m from "node:module"; m.createRequire(import.meta.url);',
  ].map(code => ({ code, errors: [{ messageId: 'commonjs' }] })),
});
