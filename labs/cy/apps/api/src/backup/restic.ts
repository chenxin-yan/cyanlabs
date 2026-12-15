import { spawnSync } from 'node:child_process';

import { Config, Effect, Schema } from 'effect';

export class BackupError extends Schema.TaggedError<BackupError, { readonly brand: unique symbol }>()('BackupError', {
  message: Schema.String,
}) {}

// Keep expected failures from the synchronous tools in the Effect error channel.
export function backupStep<A>(step: () => A) {
  return Effect.try({
    try: step,
    catch: cause => (cause instanceof BackupError ? cause : new BackupError({ message: 'Backup operation failed' })),
  });
}

// Only pass the variables needed by the selected backend. Never print configuration values.
export const resticCommand = Effect.gen(function* () {
  const repository = yield* Config.schema(
    Schema.Union([
      Schema.String.check(Schema.isStartingWith('/')),
      Schema.String.check(Schema.isStartingWith('s3:'), Schema.isMinLength(4)),
    ]),
    'RESTIC_REPOSITORY',
  ).pipe(
    Effect.mapError(() => new BackupError({ message: 'RESTIC_REPOSITORY must be an absolute path or s3: repository' })),
  );
  const env = {
    PATH: process.env.PATH,
    RESTIC_REPOSITORY: repository,
    RESTIC_PASSWORD_FILE: yield* Config.NonEmptyString('RESTIC_PASSWORD_FILE').pipe(
      Effect.mapError(() => new BackupError({ message: 'Expected RESTIC_PASSWORD_FILE' })),
    ),
    AWS_SHARED_CREDENTIALS_FILE: repository.startsWith('s3:')
      ? yield* Config.NonEmptyString('AWS_SHARED_CREDENTIALS_FILE').pipe(
          Effect.mapError(() => new BackupError({ message: 'S3 requires AWS_SHARED_CREDENTIALS_FILE' })),
        )
      : undefined,
  };
  return (action: string, ...args: Array<string>) => run('restic', [action, '--no-cache', ...args], env);
});

export function run(tool: string, args: Array<string>, env: NodeJS.ProcessEnv = { PATH: process.env.PATH }) {
  const result = spawnSync(tool, args, {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.status !== 0) {
    const operation = tool === 'restic' ? 'restic ' + args[0] : tool;
    const reason = result.signal ?? (result.status === null ? 'could not run' : `exit ${result.status}`);
    throw new BackupError({ message: `${operation} failed (${reason})` });
  }
  return result.stdout;
}
