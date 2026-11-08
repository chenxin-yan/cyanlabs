// vpx resolution fixture: a tsconfig `paths` alias, a `.js` specifier naming a `.ts` file and an
// extensionless import. Plain Node type stripping resolves none of them.
import { fromPaths } from '@fixture/paths';
import { fromJs } from './lib/js-ext.js';
import { fromBare } from './lib/bare';

console.log(JSON.stringify([fromPaths, fromJs, fromBare]));
