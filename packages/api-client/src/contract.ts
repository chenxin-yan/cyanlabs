import { HttpApi } from 'effect/http-api';
import { StatusApi } from '@cy/core/http';

export const Api = HttpApi.make('cy').add(StatusApi).prefix('/api');
