// THROWAWAY: evidence for the Atlas indexing decision, not an OS implementation.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, watch } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, posix, resolve } from "node:path";
import { BunHttpServer } from "@effect/platform-bun";
import * as PgClient from "@effect/sql-pg/PgClient";
import { Effect, Layer, Redacted, Schema } from "effect";
import { HttpRouter } from "effect/unstable/http";
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/unstable/httpapi";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { and, eq } from "drizzle-orm";
import { links, notes } from "./schema";

type FileRevision = { path: string; body: string; revision: number };
type NoteRow = typeof notes.$inferInsert;
type LinkRow = typeof links.$inferInsert;

// Does not follow symlinks or read hidden directories; the original library is read-only.
function readTree(root: string, relative = "", result = new Map<string, string>()) {
  for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const path = posix.join(relative, entry.name);
    if (entry.isDirectory()) readTree(root, path, result);
    else if (entry.isFile() && /\.md$/i.test(path)) result.set(path, readFileSync(join(root, path), "utf8"));
  }
  return result;
}

class Conflict extends Error {
  constructor(readonly currentRevision: number) { super("Stale or missing file revision"); }
}

class SyncStandIn {
  readonly root = mkdtempSync(join(tmpdir(), "PROTOTYPE-atlas-"));
  private files = new Map<string, FileRevision>();
  private sequence = 0;

  constructor(initial: Map<string, string>) {
    for (const [path, body] of initial) {
      mkdirSync(dirname(join(this.root, path)), { recursive: true });
      writeFileSync(join(this.root, path), body);
    }
  }

  snapshot() {
    const observed = readTree(this.root);
    for (const path of this.files.keys()) if (!observed.has(path)) this.files.delete(path);
    for (const [path, body] of observed) {
      if (this.files.get(path)?.body !== body) {
        this.files.set(path, { path, body, revision: ++this.sequence });
      }
    }
    return [...this.files.values()];
  }

  write(path: string, expectedRevision: number, body: string) {
    // Import an already-landed editor change even when its watcher has not fired yet.
    this.snapshot();
    const current = this.files.get(path);
    if (!current || current.revision !== expectedRevision) throw new Conflict(current?.revision ?? 0);
    // ponytail: serialized JS writers only; real Sync must arbitrate external editors and crash recovery.
    writeFileSync(join(this.root, current.path), body);
    const next = { path, body, revision: ++this.sequence };
    this.files.set(path, next);
    return next;
  }

  close() { rmSync(this.root, { recursive: true }); }
}

function metadataStrings(value: unknown, seen = new Set<object>()): string[] {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object" || seen.has(value)) return [];
  seen.add(value);
  return Object.values(value).flatMap((child) => metadataStrings(child, seen));
}

async function parse(file: FileRevision) {
  let body = file.body.replace(/^\uFEFF/, "");
  let metadata: Record<string, unknown> = {};
  let malformed = false;
  if (/^---\r?\n/.test(body)) {
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(body);
    try {
      if (!frontmatter) throw new Error("Unclosed frontmatter");
      const value = Bun.YAML.parse(frontmatter[1]!);
      if (value !== null && (typeof value !== "object" || Array.isArray(value))) throw new Error("Expected mapping");
      metadata = (value ?? {}) as Record<string, unknown>;
    } catch { malformed = true; }
    body = frontmatter ? body.slice(frontmatter[0].length) : "";
  }
  const targets: { target: string; wiki: boolean }[] = [];
  // Both native parsers respect code spans/blocks; HTML is parsed, never displayed or executed.
  const html = Bun.markdown.html([body, ...metadataStrings(metadata)].join("\n\n"), { wikiLinks: true });
  await new HTMLRewriter()
    .on("x-wikilink", { element(e) { targets.push({ target: e.getAttribute("data-target")!, wiki: true }); } })
    .on("a[href]", { element(e) { targets.push({ target: e.getAttribute("href")!, wiki: false }); } })
    .transform(new Response(html)).text();
  const tags = Array.isArray(metadata.tags) ? metadata.tags : [];
  const role = ["source", "idea", "topic"].find((role) => tags.includes(role)) ?? null;
  const note: NoteRow = {
    path: file.path, revision: file.revision,
    noteId: typeof metadata.id === "string" ? metadata.id : null,
    filename: posix.basename(file.path), role,
    status: typeof metadata.status === "string" ? metadata.status : null,
    draft: file.path.startsWith("03 resources/zettel/ideas/drafts/"), malformed,
  };
  return { note, targets };
}

async function projection(snapshot: FileRevision[]) {
  const parsed = [];
  for (const file of snapshot) parsed.push(await parse(file));
  const paths = new Set(parsed.map(({ note }) => note.path));
  const basenames = new Map<string, string[]>();
  for (const path of paths) {
    const name = posix.basename(path);
    basenames.set(name, [...(basenames.get(name) ?? []), path]);
  }
  const edges: LinkRow[] = [];
  for (const { note, targets } of parsed) {
    const seen = new Set<string>();
    for (const { target: raw, wiki } of targets) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) continue;
      let target = raw.split("#")[0]!;
      if (!wiki) { try { target = decodeURIComponent(target); } catch { continue; } }
      if (!target) target = wiki ? note.path : posix.basename(note.path);
      const name = /\.md$/i.test(target) ? target : `${target}.md`;
      const candidates = wiki && !target.includes("/")
        ? basenames.get(name) ?? []
        : [posix.normalize(wiki ? name.replace(/^\//, "") : posix.join(posix.dirname(note.path), name))].filter((p) => paths.has(p));
      const key = `${wiki}:${target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source: note.path, target, resolvedPath: candidates.length === 1 ? candidates[0]! : null,
        resolution: candidates.length === 1 ? "resolved" : candidates.length ? "ambiguous" : "missing" });
    }
  }
  return { rows: parsed.map(({ note }) => note), edges };
}

const source = "03 resources/zettel/sources/book.md";
const idea = "03 resources/zettel/ideas/drafts/a thought.md";
const project = "01 projects/demo/project.md";
const fixture = new Map([
  [source, "---\nid: note-1\ntags: [source]\nstatus: in-progress\n---\nA source.\n"],
  [idea, `---\ntags: [idea]\ntopics: ['[[03 resources/zettel/topics/future]]']\n---\n[[${source}|Book]]\n[Book](../../sources/book.md)\n[[same]]\n\n\`[[not a link]]\`\n\n\`\`\`\n[[also not a link]]\n\`\`\`\n`],
  [project, "---\nid: project-1\nstatus: active\n---\nA finite outcome.\n"],
  ["02 areas/one/same.md", "First same."], ["02 areas/two/same.md", "Second same."],
  ["+ inbox/broken.md", "---\ntags: [source\n---\nStill a readable file."],
]);

const failure = Schema.Struct({ code: Schema.String, currentRevision: Schema.Number }).pipe(HttpApiSchema.status(409));
const api = HttpApi.make("AtlasPrototype").add(HttpApiGroup.make("notes").add(
  HttpApiEndpoint.get("sources", "/sources", { query: { status: Schema.String }, success: Schema.Array(Schema.String) }),
  HttpApiEndpoint.post("edit", "/edit", {
    payload: Schema.Struct({ path: Schema.String, expectedRevision: Schema.Number, body: Schema.String }),
    success: Schema.Struct({ revision: Schema.Number }), error: failure,
  }),
));

const url = process.env.PROTOTYPE_DATABASE_URL ?? "postgres://postgres:prototype@127.0.0.1:55436/atlas_prototype";
const parsedUrl = new URL(url);
assert(["127.0.0.1", "localhost"].includes(parsedUrl.hostname) && parsedUrl.pathname === "/atlas_prototype",
  "Use a dedicated local atlas_prototype database; never a real Store");
const report: Record<string, unknown> = { bun: Bun.version, scenarios: [] };
const scenarios = report.scenarios as string[];
const run = Effect.runPromise;
const round = (value: number) => Number(value.toFixed(2));

await run(Effect.gen(function*() {
  const client = yield* PgClient.PgClient;
  const db = yield* PgDrizzle.makeWithDefaults();
  const migrations = [...new Bun.Glob("migrations/*/migration.sql").scanSync(import.meta.dir)].sort();
  assert.equal(migrations.length, 1, "This spike expects one generated scratch migration");
  const ddl = readFileSync(join(import.meta.dir, migrations[0]!), "utf8");
  // No IF NOT EXISTS: never adopt or remove another run's pre-existing schema.
  yield* client.withTransaction(Effect.gen(function*() {
    for (const statement of ddl.split("--> statement-breakpoint")) if (statement.trim()) yield* client.unsafe(statement);
  }));
  report.postgres = (yield* client`select version() as version`)[0]!.version;

  yield* Effect.tryPromise(async () => {
    let sync = new SyncStandIn(fixture);
    let queue = Promise.resolve();
    let watcher: ReturnType<typeof watch> | undefined;
    let server: ReturnType<typeof Bun.serve> | undefined;
    let dispose: (() => Promise<void>) | undefined;
    const serialize = <T>(job: () => Promise<T>) => {
      const result = queue.then(job);
      queue = result.then(() => {}, () => {});
      return result;
    };
    const rebuild = async () => {
      const { rows, edges } = await projection(sync.snapshot());
      // ponytail: full replacement on every refresh; switch to revision-stream deltas when measured refresh cost requires it.
      await run(db.transaction((tx) => Effect.gen(function*() {
        yield* tx.delete(links);
        yield* tx.delete(notes);
        for (let i = 0; i < rows.length; i += 500) yield* tx.insert(notes).values(rows.slice(i, i + 500));
        for (let i = 0; i < edges.length; i += 500) yield* tx.insert(links).values(edges.slice(i, i + 500));
      })));
    };
    const refresh = () => serialize(rebuild);
    const sourcePaths = async (status: string) => (await run(db.select({ path: notes.path }).from(notes)
      .where(and(eq(notes.role, "source"), eq(notes.status, status))).orderBy(notes.path).limit(50))).map((n) => n.path);
    const backlinks = (path: string) => run(db.select().from(links).where(eq(links.resolvedPath, path)));
    const byId = async (id: string) => {
      const matches = await run(db.select().from(notes).where(eq(notes.noteId, id)));
      return matches.length === 1 ? matches[0] : undefined;
    };
    // Projects interprets lifecycle; Notes only exposes the project.md records.
    const activeProjects = async () => (await run(db.select().from(notes).where(eq(notes.filename, "project.md"))))
      .filter((record) => record.status === "active");
    const edit = (path: string, expectedRevision: number, body: string) => serialize(async () => {
      const updated = sync.write(path, expectedRevision, body);
      await rebuild();
      return { revision: updated.revision };
    });
    try {
      await refresh();
      assert.deepEqual(await sourcePaths("in-progress"), [source]);
      assert.equal((await activeProjects())[0]!.path, project);
      assert.equal((await backlinks(source)).length, 2);
      let edges = await run(db.select().from(links));
      assert.equal(edges.length, 4, "Code spans and fences must not become backlinks");
      assert.equal(edges.filter((e) => e.resolution === "ambiguous").length, 1);
      assert.equal((await run(db.select().from(notes).where(eq(notes.malformed, true)))).length, 1);
      assert.equal((await run(db.select().from(notes).where(eq(notes.draft, true)))).length, 1);
      scenarios.push("Source status, Projects interpretation, draft discovery, metadata/body backlinks, ambiguous names, malformed YAML, code exclusion");

      const handlers = HttpApiBuilder.group(api, "notes", (h) => h
        .handle("sources", ({ query }) => Effect.promise(() => sourcePaths(query.status)))
        .handle("edit", ({ payload }) => Effect.tryPromise({
          try: () => edit(payload.path, payload.expectedRevision, payload.body),
          catch: (error) => error,
        }).pipe(Effect.catch((error) => error instanceof Conflict
          ? Effect.fail({ code: "Conflict", currentRevision: error.currentRevision }) : Effect.die(error)))));
      const web = HttpRouter.toWebHandler(HttpApiBuilder.layer(api).pipe(
        Layer.provide(handlers), Layer.provide(BunHttpServer.layerHttpServices),
      ), { disableLogger: true });
      dispose = web.dispose;
      server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => web.handler(request) });
      const post = (body: unknown) => fetch(new URL("/edit", server!.url), {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      const initial = sync.snapshot().find((n) => n.path === source)!;
      const updatedBody = initial.body.replace("in-progress", "processing");
      const response = await post({ path: source, expectedRevision: initial.revision, body: updatedBody });
      assert.equal(response.status, 200);
      const saved = await response.json() as { revision: number };
      assert.deepEqual(await (await fetch(new URL("/sources?status=processing", server.url))).json(), [source]);
      assert.equal(readFileSync(join(sync.root, source), "utf8"), updatedBody);
      const rejected = await post({ path: source, expectedRevision: initial.revision, body: "Lost update" });
      assert.equal(rejected.status, 409);
      assert.equal(readFileSync(join(sync.root, source), "utf8"), updatedBody);
      assert.equal((await post({ path: "../outside.md", expectedRevision: 0, body: "escape" })).status, 409);
      assert.equal((await post({ path: source, expectedRevision: "wrong type", body: "bad" })).status, 400);
      scenarios.push("HttpApi validated edit writes through Sync, reads own indexed update, rejects stale revision and unknown path");

      const concurrent = await Promise.all([
        post({ path: source, expectedRevision: saved.revision, body: updatedBody + "\nWriter A" }),
        post({ path: source, expectedRevision: saved.revision, body: updatedBody + "\nWriter B" }),
      ]);
      assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409]);
      for (const result of concurrent) await result.text();
      scenarios.push("Two API writers sharing a base revision: exactly one success, one conflict");

      const beforeIndexFailure = sync.snapshot().find((n) => n.path === source)!;
      const maxRevision = Math.max(...sync.snapshot().map((n) => n.revision));
      await run(client.unsafe(`alter table atlas_index_prototype.notes add constraint prototype_failure check (revision <= ${maxRevision})`));
      const committedBody = beforeIndexFailure.body + "\nSaved despite failed index refresh";
      try {
        await assert.rejects(edit(source, beforeIndexFailure.revision, committedBody));
        assert.equal(readFileSync(join(sync.root, source), "utf8"), committedBody);
        assert.equal((await byId("note-1"))!.revision, beforeIndexFailure.revision);
        assert.equal((await post({ path: source, expectedRevision: beforeIndexFailure.revision, body: "Blind retry" })).status, 409);
      } finally {
        await run(client.unsafe("alter table atlas_index_prototype.notes drop constraint prototype_failure"));
      }
      await refresh();
      assert.equal((await byId("note-1"))!.revision, sync.snapshot().find((n) => n.path === source)!.revision);
      scenarios.push("Injected SQL constraint failure leaves committed file and old intact index; blind retry conflicts; rebuild recovers");

      const beforeExternal = sync.snapshot().find((n) => n.path === source)!;
      const externalBody = beforeExternal.body.replace("processing", "reference") + "\nExternal editor";
      let resolveWatch!: () => void;
      let rejectWatch!: (error: unknown) => void;
      const watched = new Promise<void>((resolve, reject) => { resolveWatch = resolve; rejectWatch = reject; });
      watcher = watch(sync.root, { recursive: true }, () => {
        refresh().then(async () => { if ((await sourcePaths("reference")).length) resolveWatch(); }).catch(rejectWatch);
      });
      const watchdog = setTimeout(() => rejectWatch(new Error("No indexed watcher event within 10s")), 10_000);
      const watchStart = performance.now();
      try {
        writeFileSync(join(sync.root, source), externalBody);
        await watched;
      } finally { clearTimeout(watchdog); watcher.close(); watcher = undefined; await queue; }
      report.watcherFreshnessMs = round(performance.now() - watchStart);
      assert.equal((await post({ path: source, expectedRevision: beforeExternal.revision, body: "Obsolete editor" })).status, 409);
      assert.equal(readFileSync(join(sync.root, source), "utf8"), externalBody);
      scenarios.push("Scratch filesystem editor change reaches index through watcher; subsequent stale API edit conflicts");

      const renamed = source.replace("book.md", "Book.md");
      renameSync(join(sync.root, source), join(sync.root, renamed));
      await refresh();
      assert.equal((await byId("note-1"))!.path, renamed);
      assert.equal((await backlinks(renamed)).length, 0);
      assert.equal((await backlinks(source)).length, 0);
      scenarios.push("Linux case-only rename preserves frontmatter ID lookup but breaks case-sensitive path links; no implicit repair");
      const moved = "+ inbox/moved book.md";
      renameSync(join(sync.root, renamed), join(sync.root, moved));
      await refresh();
      assert.equal((await byId("note-1"))!.path, moved);
      assert.equal((await run(db.select().from(notes).where(eq(notes.path, renamed)))).length, 0);
      scenarios.push("Move changes the indexed path, not the frontmatter ID; the old path leaves the index");
      writeFileSync(join(sync.root, "+ inbox/duplicate.md"), "---\nid: note-1\n---\nA copied ID");
      await refresh();
      assert.equal(await byId("note-1"), undefined);
      rmSync(join(sync.root, "+ inbox/duplicate.md"));
      const future = join(sync.root, "03 resources/zettel/topics/future.md");
      mkdirSync(dirname(future), { recursive: true });
      writeFileSync(future, "---\ntags: [topic]\n---\nA newly written Topic");
      await refresh();
      assert.equal((await backlinks("03 resources/zettel/topics/future.md")).length, 1);
      const stable = JSON.stringify({ notes: await run(db.select().from(notes).orderBy(notes.path)), links: await run(db.select().from(links).orderBy(links.source, links.target)) });
      await run(db.delete(links)); await run(db.delete(notes));
      await refresh();
      assert.equal(JSON.stringify({ notes: await run(db.select().from(notes).orderBy(notes.path)), links: await run(db.select().from(links).orderBy(links.source, links.target)) }), stable);
      scenarios.push("Duplicate IDs fail closed, prospective Topic links resolve on creation, discarded index rebuilds identically");
      await server.stop(true); server = undefined;
      await dispose(); dispose = undefined;

      const benchmarks = [];
      const sampleArg = process.argv[2];
      const datasets: [string, Map<string, string>][] = [["atlas-fixture", fixture]];
      if (sampleArg) datasets.push(["private-markdown-sample", readTree(resolve(sampleArg))]);
      const synthetic = new Map<string, string>();
      for (let i = 0; i < 10_000; i++) synthetic.set(`03 resources/zettel/sources/note ${i}.md`,
        `---\nid: synthetic-${i}\ntags: [source]\nstatus: ${i % 3 ? "reference" : "processing"}\n---\n[[03 resources/zettel/sources/note ${(i + 1) % 10_000}]]\n${"Sample prose. ".repeat(60)}`);
      datasets.push(["synthetic-10000", synthetic]);
      for (const [name, dataset] of datasets) {
        sync.close(); sync = new SyncStandIn(dataset);
        const durations = [];
        for (let i = 0; i < 3; i++) {
          const start = performance.now(); await refresh(); durations.push(round(performance.now() - start));
        }
        const queryTimes = [];
        for (let i = 0; i < 110; i++) {
          const start = performance.now(); await sourcePaths("processing");
          if (i >= 10) queryTimes.push(performance.now() - start);
        }
        queryTimes.sort((a, b) => a - b);
        const rows = await run(db.select().from(notes));
        edges = await run(db.select().from(links));
        benchmarks.push({ name, files: dataset.size, bytes: [...dataset.values()].reduce((n, body) => n + Buffer.byteLength(body), 0),
          fullRefreshMs: durations, sourceQueryMs: { p50: round(queryTimes[49]!), p95: round(queryTimes[94]!) },
          returnedSources: (await sourcePaths("processing")).length,
          malformed: rows.filter((n) => n.malformed).length, sourceRoles: rows.filter((n) => n.role === "source").length,
          links: edges.length, resolved: edges.filter((e) => e.resolution === "resolved").length,
          ambiguous: edges.filter((e) => e.resolution === "ambiguous").length });
      }
      report.benchmarks = benchmarks;
    } finally {
      watcher?.close();
      await server?.stop(true);
      await dispose?.();
      await queue;
      sync.close();
      await run(client.unsafe("drop schema atlas_index_prototype cascade"));
    }
  });
}).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) }))));
console.log(JSON.stringify(report, null, 2));
