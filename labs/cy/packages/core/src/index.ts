import { Schema } from 'effect';

import { Release } from './contracts.ts';

// The one Cy release identity shared by the API, the CLI and its skills. Each application build
// replaces this expression with the release it is given; source run without a build is `dev`.
export const release = Schema.decodeUnknownSync(Release)(process.env.CY_RELEASE ?? 'dev');
