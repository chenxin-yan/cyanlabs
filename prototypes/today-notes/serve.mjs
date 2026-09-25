import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  if (path !== '/' && path !== '/prototype.html') { response.writeHead(404).end(); return; }
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "frame-ancestors 'none'; connect-src 'none'; img-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
  });
  response.end(readFileSync(new URL('./prototype.html', import.meta.url)));
}).listen(4337, '127.0.0.1', () => console.log('Today/Notes prototype ready: http://127.0.0.1:4337'));
