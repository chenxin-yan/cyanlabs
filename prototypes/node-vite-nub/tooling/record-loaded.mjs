// `node --import` hook for the runner and task-cache checks: on exit, appends to
// $PROBE_LOADED_LOG the Effect and Vite+ core copies this process resolved and the
// workspace source files it loaded.
import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const effect = new Set();
const core = new Set();
const workspace = new Set();
registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    const copy = result.url.match(/\/node_modules\/\.pnpm\/([^/]+)\/node_modules\/effect\//);
    const coreCopy = result.url.match(/\/node_modules\/\.pnpm\/([^/]+)\/node_modules\/@voidzero-dev\/vite-plus-core\//);
    if (copy) effect.add(copy[1]);
    else if (coreCopy) core.add(coreCopy[1]);
    else if (/\/packages\/[^/]+\/src\//.test(result.url) && !result.url.includes('/node_modules/'))
      workspace.add(result.url);
    return result;
  },
});
process.on('exit', () => {
  const record = {
    pid: process.pid,
    argv: process.argv.slice(1),
    execArgv: process.execArgv,
    effect: [...effect],
    core: [...core],
    workspace: [...workspace],
  };
  appendFileSync(process.env.PROBE_LOADED_LOG, `${JSON.stringify(record)}\n`);
});
