import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  const font = path.match(/^\/fonts\/(Jost|JetBrainsMono|Figtree)\.ttf$/);
  if (font) {
    response.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(readFileSync(new URL(`./fonts/${font[1]}.ttf`, import.meta.url)));
    return;
  }
  if (path !== '/' && path !== '/prototype.html') { response.writeHead(404).end(); return; }
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "frame-ancestors 'none'; connect-src 'none'; img-src 'none'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
  });
  response.end(readFileSync(new URL('./prototype.html', import.meta.url)));
}).listen(4337, '127.0.0.1', () => console.log('Today/Notes prototype ready: http://127.0.0.1:4337'));
