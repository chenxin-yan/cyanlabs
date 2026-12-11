import { StatusApi } from '@cyanlabs/core/http';
import { HttpApi } from 'effect/http-api';

export const Api = HttpApi.make('cy').add(StatusApi).prefix('/api');
