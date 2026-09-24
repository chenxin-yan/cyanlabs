import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig, type Plugin } from "vite";

const browserBoundary: Plugin = {
  name: "probe-browser-boundary",
  generateBundle(_options, bundle) {
    if (this.environment.name !== "client") return;
    const modules = Object.values(bundle).flatMap((item) =>
      item.type === "chunk" ? Object.keys(item.modules) : [],
    );
    const forbidden = modules.filter((id) =>
      /@effect\/(platform-bun|sql-pg)|drizzle-orm|\/alchemy\/|__vite-browser-external|node:(fs|net|tls)/.test(
        id,
      ),
    );
    if (forbidden.length) this.error("Server modules in browser: " + forbidden.join(", "));
    if (!modules.some((id) => id.includes("packages/api-client/src/index.ts")))
      this.error("Source-exported shared client missing from browser bundle");
    this.emitFile({
      type: "asset",
      fileName: "probe-browser-modules.json",
      source: JSON.stringify(modules, null, 2),
    });
  },
};

export default defineConfig({ plugins: [sveltekit({ adapter: adapter() }), browserBoundary] });
