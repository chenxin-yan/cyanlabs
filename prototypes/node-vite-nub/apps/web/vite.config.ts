import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { isAbsolute, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite-plus';

const probeRoot = fileURLToPath(new URL('../..', import.meta.url));

// Fails the client build if a server-only module reaches the browser bundle.
const browserBoundary: Plugin = {
  name: 'probe-browser-boundary',
  generateBundle(_options, bundle) {
    if (this.environment.name !== 'client') return;
    const modules = Object.values(bundle).flatMap(item => (item.type === 'chunk' ? Object.keys(item.modules) : []));
    const forbidden = modules.filter(id =>
      /@effect\/(platform-node|sql-pg)|drizzle-orm|packages\/db\/|__vite-browser-external|node:(fs|net|tls)/.test(id),
    );
    if (forbidden.length) this.error('Server modules in browser: ' + forbidden.join(', '));
    if (!modules.some(id => id.includes('packages/api-client/src/index.ts')))
      this.error('Source-exported shared client missing from browser bundle');
    // Diagnostic inventory for evidence only; not a public OS asset. Served with the client build,
    // so module ids are relative to the probe root: no host paths.
    const inventory = modules.map(id => (isAbsolute(id) ? relative(probeRoot, id) : id));
    if (inventory.some(id => isAbsolute(id) || id.startsWith('..'))) this.error('Host path in module inventory');
    this.emitFile({
      type: 'asset',
      fileName: 'probe-browser-modules.json',
      source: JSON.stringify(inventory, null, 2),
    });
  },
};

export default defineConfig({
  plugins: [
    // Kit's default version name is the build time, a hidden input a cached build would replay.
    // The release identity is PROBE_RELEASE instead, declared in the root web:build task cache.
    // apps/web tasks live in the root vite.config.ts: see the note there.
    sveltekit({ adapter: adapter(), version: { name: process.env.PROBE_RELEASE ?? 'dev' } }),
    browserBoundary,
  ],
  // Playwright owns browser.spec.ts; Vitest must not discover it.
  test: { include: ['src/**/*.test.ts'] },
});
