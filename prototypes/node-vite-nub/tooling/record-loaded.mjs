// `node --import` hook for the runner tests: on exit, appends to $PROBE_LOADED_LOG the
// Effect copies this process resolved and the workspace source files it loaded.
import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const effect = new Set();
const workspace = new Set();
registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    const copy = result.url.match(/\/node_modules\/\.pnpm\/([^/]+)\/node_modules\/effect\//);
    if (copy) effect.add(copy[1]);
    else if (/\/packages\/[^/]+\/src\//.test(result.url) && !result.url.includes('/node_modules/'))
      workspace.add(result.url);
    return result;
  },
});
process.on('exit', () => {
  const record = { pid: process.pid, execArgv: process.execArgv, effect: [...effect], workspace: [...workspace] };
  appendFileSync(process.env.PROBE_LOADED_LOG, `${JSON.stringify(record)}\n`);
});
