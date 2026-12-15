import { Admission, StatusApi } from '@cy/core/http';
import { HttpApi } from 'effect/http-api';

export const Api = HttpApi.make('cy').add(StatusApi).prefix('/api').middleware(Admission);
