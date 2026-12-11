import { defineConfig } from '@crustjs/config';
import { Crust } from '@crustjs/core';
import { handler, standardSchema } from '@crustjs/effect';
import { help, json, version } from '@crustjs/extensions';
import { skillFiles } from '@crustjs/skills';
import { Data, Effect } from 'effect';
import { makeClient } from '@cyanlabs/api-client';
import { release } from '@cyanlabs/core';
import { Status } from '@cyanlabs/core/contracts';

const config = defineConfig({
  name: 'cy',
  user: {
    server: {
      type: 'string',
      description: 'Address of the Cy server, such as https://cy.example.com',
      env: 'CY_SERVER',
      required: true,
      parse: address => {
        if (/^https?:\/\//.test(address) && URL.canParse(address)) return address;
        throw new Error('Expected a server address such as https://cy.example.com.');
      },
    },
  },
});

// `code` is what `--json` prints, so a caller can tell failures apart without reading the message.
class Unreachable extends Data.TaggedError('Unreachable')<{ readonly message: string }> {
  readonly code = 'UNREACHABLE';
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
          stdout(`release  ${status.release}`);
          return status;
        }),
      ),
  );

if (import.meta.main) await app.execute();
