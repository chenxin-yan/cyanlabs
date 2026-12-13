import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

export function initRestic(dir: string) {
  const password = crypto.randomUUID();
  const repo = { RESTIC_REPOSITORY: dir + '/repo', RESTIC_PASSWORD_FILE: dir + '/password' };
  writeFileSync(repo.RESTIC_PASSWORD_FILE, password, { mode: 0o600 });
  execFileSync('restic', ['init'], { env: { PATH: process.env.PATH, HOME: dir, ...repo } });
  return { password, repo };
}
