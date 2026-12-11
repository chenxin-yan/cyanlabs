import { HttpApi } from 'effect/http-api';
import { StatusApi } from '@cyanlabs/core/http';

export const Api = HttpApi.make('cy').add(StatusApi).prefix('/api');
