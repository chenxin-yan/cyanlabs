import { HttpApiEndpoint, HttpApiGroup } from 'effect/http-api';

import { Status } from './contracts.ts';

// Status belongs to no Module, so Core describes it.
export const StatusApi = HttpApiGroup.make('status').add(HttpApiEndpoint.get('get', '/status', { success: Status }));
