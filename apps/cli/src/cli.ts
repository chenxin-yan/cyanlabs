import { defineConfig } from '@crustjs/config';
import { Crust, errorDetails } from '@crustjs/core';
import { handler, standardSchema } from '@crustjs/effect';
import { help, json, version } from '@crustjs/extensions';
import { skillFiles } from '@crustjs/skills';
import { makeClient } from '@cyanlabs/api-client';
import { release } from '@cyanlabs/core';
import { Status } from '@cyanlabs/core/contracts';
import { Data, Effect } from 'effect';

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

class Unhealthy extends Data.TaggedError('Unhealthy')<{
  readonly message: string;
  readonly [errorDetails]: typeof Status.Type;
}> {
  readonly code = 'UNHEALTHY';
}

export const app = new Crust('cy', { description: 'Cy from the terminal', version: release })
  .extend(help(), version(), json(), skillFiles(), config.extension)
  .command('status', { description: 'Report whether Cy is healthy and which release is running' }, command =>
    command
      .flags({ server: config.flag('server') })
      .output(standardSchema(Status))
      .action(
        handler(function* ({ flags, stdout }) {
          const client = yield* makeClient(flags.server);
          const status = yield* client.status.get().pipe(
            Effect.catchIf(
              error => error._tag === 'HttpClientError' && error.reason._tag === 'TransportError',
              () => new Unreachable({ message: `Cannot reach the Cy server at ${flags.server}.` }),
            ),
          );
          const { schemaVersion, databaseUp, diskUsedPercent, diskLimitPercent, latestRun, lastGoodBackup } = status;
          const disk = diskUsedPercent === null ? 'unknown' : diskUsedPercent + '%';
          const diskReport = `${disk} (limit ${diskLimitPercent}%)`;
          const database = databaseUp ? 'up' : 'down';
          const missing = databaseUp ? 'none' : 'unknown';
          const latest = latestRun
            ? `${latestRun.kind} ${latestRun.succeeded ? 'succeeded' : 'failed'} at ${latestRun.finishedAt}`
            : missing;
          const stale = lastGoodBackup && lastGoodBackup.ageSeconds > 24 * 60 * 60;
          const backup = lastGoodBackup
            ? `${lastGoodBackup.finishedAt} (${Math.floor(lastGoodBackup.ageSeconds / 3600)}h ago${stale ? ', stale' : ''})`
            : missing;
          if (
            !databaseUp ||
            diskUsedPercent === null ||
            diskUsedPercent > diskLimitPercent ||
            !lastGoodBackup ||
            stale
          ) {
            return yield* new Unhealthy({
              message: `Cy unhealthy: database ${database}, disk ${diskReport}, latest run ${latest}, last good backup ${backup}, release ${status.release}, schema ${schemaVersion}`,
              [errorDetails]: status,
            });
          }
          stdout(`release  ${status.release}`);
          stdout(`schema   ${schemaVersion}`);
          stdout(`database ${database}`);
          stdout(`disk     ${diskReport}`);
          stdout(`latest run        ${latest}`);
          stdout(`last good backup  ${backup}`);
          return status;
        }),
      ),
  );

if (import.meta.main) {
  await app.execute();
}
