import process from 'node:process';
import type { Handle } from '@sveltejs/kit/hooks';

// adapter-node emits this after in-flight requests drained; the browser test reads it.
process.on('sveltekit:shutdown', reason => console.log(`DRAINED_${reason}`));

export const handle: Handle = async ({ event, resolve }) => {
  if (event.url.pathname.startsWith('/api/')) {
    const origin = new URL(process.env.PROBE_API_URL ?? 'http://invalid');
    if (origin.hostname !== '127.0.0.1') throw new Error('Probe API must be loopback');
    const target = new URL(event.url.pathname.slice(4) + event.url.search, origin);
    return fetch(new Request(target, event.request));
  }
  return resolve(event);
};
