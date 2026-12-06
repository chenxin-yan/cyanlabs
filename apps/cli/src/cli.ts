import { defineConfig } from '@crustjs/config';
import { Crust } from '@crustjs/core';
import { handler } from '@crustjs/effect';
import { help, json, version } from '@crustjs/extensions';
import { skills } from '@crustjs/skills';
import { Data, Effect, Schema } from 'effect';
import { makeClient } from '@cy/api-client';
import { release } from '@cy/core';
import { Status } from '@cy/core/contracts';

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
  .extend(help(), version(), json(), skills({ autoUpdate: false, defaultScope: 'global' }), config.extension)
  .command('status', { description: 'Report whether Cy is healthy and which release is running' }, command =>
    command
      .flags({ server: config.flag('server') })
      // Validates the result and puts its JSON Schema in the generated skill.
      .output(Schema.toStandardJSONSchemaV1(Schema.toStandardSchemaV1(Status)))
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
