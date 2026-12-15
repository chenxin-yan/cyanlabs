import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware } from 'effect/http-api';

import { ReleaseMismatch, Status } from './contracts.ts';

export const requestHeader = 'x-cy-request';
export const releaseHeader = 'x-cy-release';
export class Admission extends HttpApiMiddleware.Service<Admission>()('@cy/core/Admission', {
  error: ReleaseMismatch,
  requiredForClient: true,
}) {}

// Status belongs to no Module, so Core describes it.
export const StatusApi = HttpApiGroup.make('status').add(HttpApiEndpoint.get('get', '/status', { success: Status }));
