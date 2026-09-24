import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const result = await build({ entryPoints: ['app.mjs'], bundle: true, write: false, format: 'iife', minify: true, target: 'es2022' });
const script = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const hash = createHash('sha256').update(script).digest('base64');
const html = readFileSync('shell.html', 'utf8').replace('__SCRIPT_HASH__', hash).replace('__SCRIPT__', () => script);
writeFileSync('prototype.html', html);
console.log('Built self-contained prototype.html (' + Buffer.byteLength(html) + ' bytes).');
