// Observation (not a gate): what the browser gets from the Kit /api forwarder when the API connection resets.
// Usage (apps/web, after web:build, inside nix develop): node ../../evidence/2026-11-08/fix2/kit-upstream-reset.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
const proxy = createServer(req => req.socket.resetAndDestroy());
proxy.listen(0, '127.0.0.1'); await once(proxy, 'listening');
const kit = spawn(process.execPath, ['build'], { env: { ...process.env, HOST: '127.0.0.1', PORT: '0', PROBE_API_URL: `http://127.0.0.1:${proxy.address().port}`, PROTOCOL_HEADER: 'x-forwarded-proto' }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
const base = await new Promise(r => kit.stdout.on('data', c => { out += c; const m = out.match(/Listening on (\S+)/); if (m) r(m[1]); }));
const res = await fetch(base + '/api/value', { headers: { 'x-forwarded-proto': 'http' } });
console.log('browser-side status for an upstream reset:', res.status);
kit.kill(); proxy.close();
