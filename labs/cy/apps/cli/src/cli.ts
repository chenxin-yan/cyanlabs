import { handler, layer, standardSchema } from '@crustjs/effect';
import { ApiClient } from '@cy/api-client';
import { Api } from '@cy/api-client/contract';
import { release } from '@cy/core';
import { Release, Status } from '@cy/core/contracts';
import { NodeHttpClient } from '@effect/platform-node';
import { Crust, errorDetails } from 'crustjs';
import { defineConfig } from 'crustjs/config';
import { help, json, version } from 'crustjs/extensions';
import { skillFiles } from 'crustjs/skills';
import { Data, Effect, Schema } from 'effect';
import type { HttpClientResponse } from 'effect/http';
import { HttpApiClient } from 'effect/http-api';

const config = defineConfig({
  name: 'cy',
  user: {
    server: {
      type: 'string',
      description: 'Address of the Cy server, such as https://cy.example.com',
      env: 'CY_SERVER',
      required: true,
      parse: address => {
        if (/^https?:\/\//.test(address) && URL.canParse(address)) {
          return address;
        }
        throw new Error('Expected a server address such as https://cy.example.com.');
      },
    },
  },
});

// `code` is what `--json` prints, so a caller can tell failures apart without reading the message.
class Unreachable extends Data.TaggedError('Unreachable')<{ readonly message: string }> {
  readonly code = 'UNREACHABLE';
}

class TimedOut extends Data.TaggedError('TimedOut')<{ readonly message: string }> {
  readonly code = 'TIMEOUT';
}

class Mismatch extends Data.TaggedError('Mismatch')<{
  readonly message: string;
  readonly [errorDetails]: Pick<typeof Status.Type, 'release' | 'clientRelease'>;
}> {
  readonly code = 'RELEASE_MISMATCH';
}

function mismatch(serverRelease: string) {
  return new Mismatch({
    message: `Release mismatch: CLI ${release}, server ${serverRelease}. Update them to the same release.`,
    [errorDetails]: { clientRelease: release, release: serverRelease },
  });
}

const decodeStatus = HttpApiClient.decodeResponse(Api, { group: 'status', endpoint: 'get' });
const hasRelease = Schema.is(Schema.Struct({ release: Release }));

function readStatus(response: HttpClientResponse.HttpClientResponse) {
  // Older servers can identify their release even when their health payload no longer decodes.
  return decodeStatus(response).pipe(
    Effect.catchTag('SchemaError', error =>
      Effect.gen(function* () {
        if (response.status === 200) {
          const body = yield* response.json;
          if (hasRelease(body) && body.release !== release) {
            return yield* mismatch(body.release);
          }
        }
        return yield* error;
      }),
    ),
  );
}

class Unhealthy extends Data.TaggedError('Unhealthy')<{
  readonly message: string;
  readonly [errorDetails]: typeof Status.Type;
}> {
  readonly code = 'UNHEALTHY';
}

function backupAge(seconds: number) {
  if (seconds < 60) {
    return 'Just now';
  }
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)}m ago`;
  }
  return `${Math.floor(seconds / 3600)}h ago`;
}

export const app = new Crust('cy', { description: 'Cy from the terminal', version: release })
  .extend(help(), version(), json(), skillFiles(), config.extension)
  .command('status', { description: 'Report whether Cy is healthy and which release is running' }, command =>
    command
      .provide(layer('http', NodeHttpClient.layerNodeHttp)())
      .flags({ server: config.flag('server') })
      .output(standardSchema(Status))
      .action(
        handler(function* ({ flags, stdout }) {
          const client = yield* ApiClient.make(flags.server, release);
          const status = yield* client.status.get({ responseMode: 'response-only' }).pipe(
            Effect.flatMap(readStatus),
            Effect.timeoutOrElse({
              duration: '5 seconds',
              orElse: () => new TimedOut({ message: 'Cy status timed out after 5 seconds.' }),
            }),
            Effect.catchTag('ReleaseMismatch', error => mismatch(error.release)),
            Effect.catchIf(
              error => error._tag === 'HttpClientError' && error.reason._tag === 'TransportError',
              () => new Unreachable({ message: `Cannot reach the Cy server at ${flags.server}.` }),
            ),
          );
          if (status.release !== release) {
            return yield* mismatch(status.release);
          }
          const { database, disk, backup } = status;
          const { lastSuccess, latestRun } = backup;
          const issues = [];
          if (!database.available) {
            issues.push('database down');
          } else if (!lastSuccess) {
            issues.push('no successful backup');
          } else if (lastSuccess.ageSeconds > 24 * 3600) {
            issues.push(`backup stale (last success ${backupAge(lastSuccess.ageSeconds)})`);
          }
          if (disk.usedPercent === null) {
            issues.push('disk usage unknown');
          } else if (disk.usedPercent > disk.limitPercent) {
            issues.push(`disk ${disk.usedPercent}% used (limit ${disk.limitPercent}%)`);
          }
          const failed =
            latestRun && !latestRun.succeeded
              ? `Latest ${latestRun.kind === 'backup' ? 'backup attempt' : `${latestRun.kind} check`} failed.`
              : null;
          const version = /^[a-f0-9]{40}$/i.test(status.release) ? status.release.slice(0, 7) : status.release;
          if (issues.length) {
            return yield* new Unhealthy({
              message: `Cy is unhealthy (release ${version}): ${issues.join(', ')}.${failed ? ` ${failed}` : ''}`,
              [errorDetails]: status,
            });
          }
          stdout('Cy is healthy\n');
          stdout('  Database   Connected');
          stdout(`  Disk       ${disk.usedPercent}% used`);
          stdout(`  Backup     ${lastSuccess ? backupAge(lastSuccess.ageSeconds) : 'Unknown'}`);
          stdout(`  Release    ${version}`);
          if (failed) {
            stdout(`\nWarning: ${failed}`);
          }
          return status;
        }),
      ),
  );

if (import.meta.main) {
  await app.execute();
}
