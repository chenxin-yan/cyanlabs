import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { parseSync } from "oxc-parser";
import { parse } from "svelte/compiler";

export async function checkArchitecture(root) {
  const workspaces = [];
  for (const pattern of ["apps/*/package.json", "packages/*/package.json"]) {
    for await (const file of new Bun.Glob(pattern).scan({ cwd: root })) {
      const manifest = JSON.parse(readFileSync(resolve(root, file), "utf8"));
      workspaces.push({ ...manifest, dir: realpathSync(dirname(resolve(root, file))) });
    }
  }
  if (!workspaces.length) throw new Error("No workspaces parsed");
  const owner = (file) => workspaces.find((w) => file.startsWith(w.dir + "/"));
  const graph = new Map(workspaces.map((w) => [w.name, new Set()]));
  let parsed = 0;
  for (const workspace of workspaces) {
    for await (const path of new Bun.Glob("src/**").scan({ cwd: workspace.dir, onlyFiles: true })) {
      if (!/\.(ts|js|mjs|svelte)$/.test(path)) continue;
      const file = resolve(workspace.dir, path);
      const fail = (reason) => {
        throw new Error(`${relative(root, file)}: ${reason}`);
      };
      const source = readFileSync(file, "utf8");
      let ast;
      if (file.endsWith(".svelte")) {
        ast = parse(source, { modern: true });
      } else {
        const result = parseSync(file, source);
        if (result.errors.length) fail("parse error: " + result.errors[0].message);
        ast = result.program;
      }
      parsed++;
      function edge(specifier) {
        if (typeof specifier !== "string") fail("computed import");
        let target;
        try {
          target = Bun.resolveSync(specifier, dirname(file));
        } catch {
          fail("unresolved import: " + specifier);
        }
        if (target.startsWith("node:")) return;
        const destination = owner(realpathSync(target));
        if (!destination || destination === workspace) return;
        const subpath =
          specifier === destination.name
            ? "."
            : "./" + specifier.slice(destination.name.length + 1);
        if (specifier !== destination.name && !specifier.startsWith(destination.name + "/"))
          fail("non-canonical workspace import");
        if (!Object.hasOwn(destination.exports ?? {}, subpath)) fail("private workspace entry");
        if (destination.name === "@os/db") fail("runtime import of migration tooling");
        if (destination.dir.includes("/apps/")) fail("application source import");
        if (subpath === "./server" && workspace.name !== "@os/api")
          fail("server implementation import");
        graph.get(workspace.name).add(destination.name);
      }
      function visit(node) {
        if (!node || typeof node !== "object") return;
        if (
          ["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration"].includes(
            node.type,
          ) &&
          node.source
        )
          edge(node.source.value);
        if (node.type === "ImportExpression") edge(node.source?.value);
        if (node.type === "TSImportType") edge(node.source?.value ?? node.argument?.literal?.value);
        if (node.type === "TSImportEqualsDeclaration") fail("CommonJS import");
        if (
          node.type === "CallExpression" &&
          ["require", "createRequire"].includes(node.callee?.name)
        )
          fail("CommonJS escape");
        if (node.type === "ImportSpecifier" && node.imported?.name === "createRequire")
          fail("CommonJS escape");
        for (const child of Object.values(node)) {
          if (Array.isArray(child)) child.forEach(visit);
          else if (child && typeof child === "object") visit(child);
        }
      }
      visit(ast);
    }
  }
  if (!parsed) throw new Error("No source files parsed");
  const complete = new Set();
  function visit(name, path = []) {
    if (path.includes(name)) throw new Error("workspace cycle: " + [...path, name].join(" -> "));
    if (complete.has(name)) return;
    for (const next of graph.get(name)) visit(next, [...path, name]);
    complete.add(name);
  }
  for (const workspace of workspaces) visit(workspace.name);
  return { parsed, workspaces: workspaces.length };
}

if (import.meta.main) console.log(await checkArchitecture(resolve(process.argv[2] ?? ".")));
