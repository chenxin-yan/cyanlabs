import { QueryClient, dehydrate } from '@tanstack/svelte-query';
import { counterOptions } from '#lib/counter.ts';
import type { PageServerLoad } from './$types';

// One QueryClient per request, fed by Kit's request-specific fetch (cookies forwarded).
export const load: PageServerLoad = async ({ fetch, url, cookies }) => {
  const client = new QueryClient();
  const apiUrl = url.origin + '/api';
  try {
    await client.query(counterOptions(apiUrl, fetch, true));
    return { owner: cookies.get('probe') ?? 'anonymous', apiUrl, dehydrated: dehydrate(client) };
  } finally {
    client.clear();
  }
};
