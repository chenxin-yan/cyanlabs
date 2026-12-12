import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const migrate = fileURLToPath(new URL('../apps/api/dist/migrate.mjs', import.meta.url));

// A short, private socket directory lets concurrent suites use the same port without any TCP listener.
export function startPostgres() {
  const { PATH } = process.env;
  if (!PATH) {
    throw new Error('Postgres tests need the development shell on PATH');
  }
  const dir = mkdtempSync('/tmp/cy-pg-');
  const data = dir + '/data';
  const env = { PATH, HOME: dir, CY_POSTGRES_SOCKET: dir, CY_STATE_DIR: dir };
  function run(file: string, args: Array<string>) {
    return execFileSync(file, args, { env, encoding: 'utf8' });
  }
  function stop() {
    if (existsSync(data + '/postmaster.pid')) {
      run('pg_ctl', ['-D', data, '-w', 'stop']);
    }
  }
  function cleanup() {
    stop();
    rmSync(dir, { recursive: true, force: true });
  }
  try {
    run('initdb', ['-D', data, '--auth-local=peer', '--auth-host=reject', '--no-sync', '--no-locale', '-E', 'utf8']);
    run('pg_ctl', ['-D', data, '-l', dir + '/server.log', '-o', "-h '' -k " + dir, '-w', 'start']);
    run('createdb', ['-h', dir, 'cy']);
    return { env, stop, cleanup, migrate: () => run(process.execPath, [migrate]) };
  } catch (error) {
    cleanup();
    throw error;
  }
}
