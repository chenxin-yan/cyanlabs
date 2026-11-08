import { afterAll, expect, it } from 'vite-plus/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Effect } from 'effect';
import { makeClient } from '@probe/api-client';

// API release artifact: the `vp pack` output in dist/ (task `build`) runs with plain Node, then
// `pnpm deploy --prod` copies it with its production dependencies to a directory outside the
// repository, where the release migration step and the host run against the disposable cluster
// from with-postgres.sh. No loader: children get no --import/--loader flags and no NODE_OPTIONS.
const probeRoot = resolve('../..');
const scratch = mkdtempSync(join(tmpdir(), 'os-probe-api-artifact-'));
const deployed = join(scratch, 'api');
const children: ChildProcess[] = [];
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
// The Nix pnpm: `vp run` puts a Vite+-downloaded pnpm first on task PATH (evidence/RESULTS.md).
const pnpm = process.env
  .PATH!.split(':')
  .map(dir => join(dir, 'pnpm'))
  .find(file => file.startsWith('/nix/store/') && existsSync(file))!;

function start(file: string, args: string[], cwd: string) {
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  const child = spawn(process.execPath, [file, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let stdout = '';
  let stderr = '';
  child.stdout!.on('data', chunk => {
    stdout += chunk;
  });
  child.stderr!.on('data', chunk => {
    stderr += chunk;
  });
  const exited = once(child, 'exit').then(([code, signal]) => ({ code, signal, stdout, stderr }));
  const ready = async () => {
    while (!/API_READY \S+\n/.test(stdout)) {
      if (child.exitCode !== null) throw new Error(`exited before API_READY: ${stdout}${stderr}`);
      await Promise.race([once(child.stdout!, 'data'), exited]);
    }
    return stdout.match(/API_READY (\S+)\n/)![1]!;
  };
  return { child, exited, ready };
}

// Typed calls through the shared client, then SIGTERM: Effect runMain reports it as 130.
async function serveAndStop(cwd: string) {
  const host = start('dist/main.mjs', [], cwd);
  const baseUrl = await host.ready();
  const call = <A, E>(f: (client: Effect.Success<ReturnType<typeof makeClient>>) => Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.flatMap(makeClient(baseUrl), f));
  expect(await call(c => c.counter.set({ payload: { value: 3 } }))).toEqual({ owner: 'anonymous', value: 3 });
  expect(await call(c => c.counter.get())).toEqual({ owner: 'anonymous', value: 3 });
  host.child.kill('SIGTERM');
  const result = await host.exited;
  expect({ code: result.code, stderr: result.stderr }).toEqual({ code: 130, stderr: '' });
  expect(result.stdout).toMatch(/API_STOPPED\n$/);
}

afterAll(() => {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  rmSync(scratch, { recursive: true, force: true });
});

it('dist inlines the workspace packages and imports only node builtins and declared dependencies', () => {
  expect(existsSync('dist/main.mjs'), 'run `vp run build` first').toBe(true);
  const allowed = new Set([...Object.keys(manifest.dependencies), ...builtinModules.map(name => `node:${name}`)]);
  for (const file of ['dist/main.mjs', 'dist/migrate.mjs']) {
    const code = readFileSync(file, 'utf8');
    const specifiers = [...code.matchAll(/^import .*?from "([^"]+)";$/gm)].map(match => match[1]!);
    const packages = specifiers.map(s =>
      s.startsWith('node:')
        ? s
        : s
            .split('/')
            .slice(0, s.startsWith('@') ? 2 : 1)
            .join('/'),
    );
    expect(
      packages.filter(name => !allowed.has(name)),
      file,
    ).toEqual([]);
    expect(code).not.toMatch(/@probe\/|\.ts"/);
  }
  // The shared HttpApi contract from packages/counter is inlined, not imported.
  expect(readFileSync('dist/main.mjs', 'utf8')).toContain('HttpApi.make("probe")');
  expect(readdirSync('dist/migrations')).toEqual(readdirSync('../../packages/db/migrations'));
});

it('plain Node runs dist in place without a loader', async () => {
  await serveAndStop(process.cwd());
});

it('pnpm deploy --prod copies dist and only production dependencies outside the repository', () => {
  expect(execFileSync(pnpm, ['--version'], { encoding: 'utf8' }).trim()).toBe(
    JSON.parse(readFileSync(join(probeRoot, 'package.json'), 'utf8')).engines.pnpm,
  );
  const output = execFileSync(pnpm, ['--filter', '@probe/api', '--prod', 'deploy', deployed], {
    cwd: probeRoot,
    encoding: 'utf8',
  });
  console.log(`$ ${pnpm} --filter @probe/api --prod deploy <scratch>/api\n${output}`);
  for (let dir = scratch; dir !== dirname(dir); dir = dirname(dir)) {
    expect(existsSync(join(dir, 'node_modules')), dir).toBe(false);
    expect(existsSync(join(dir, 'pnpm-workspace.yaml')), dir).toBe(false);
  }
  // package.json and the files list; pnpm also writes the deploy's own lockfile and settings.
  expect(readdirSync(deployed).sort()).toEqual([
    'dist',
    'node_modules',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
  ]);
  expect(readdirSync(join(deployed, 'dist')).sort()).toEqual(['main.mjs', 'migrate.mjs', 'migrations']);
  // Top-level links only: .pnpm (the virtual store) and pnpm state files start with a dot.
  const top = readdirSync(join(deployed, 'node_modules')).filter(name => !name.startsWith('.'));
  const installed = top.flatMap(name =>
    name.startsWith('@') ? readdirSync(join(deployed, 'node_modules', name)).map(sub => `${name}/${sub}`) : [name],
  );
  expect(installed.sort()).toEqual(Object.keys(manifest.dependencies).sort());
});

it('the deployed copy migrates the disposable database and serves the API', async () => {
  expect(process.env.PROBE_DATABASE_URL, 'run inside with-postgres.sh').toMatch(/^postgres:\/\/postgres@127\.0\.0\.1:/);
  for (let run = 0; run < 2; run++) {
    const migrated = await start('dist/migrate.mjs', ['dist/migrations'], deployed).exited;
    expect({ code: migrated.code, stdout: migrated.stdout, stderr: migrated.stderr }).toEqual({
      code: 0,
      stdout: 'MIGRATIONS_OK_RELEASE_MAY_CONTINUE\n',
      stderr: '',
    });
  }
  await serveAndStop(deployed);
});
