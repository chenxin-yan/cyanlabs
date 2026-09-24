import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('./prototype.html', import.meta.url));
createServer((request, response) => {
  if (request.url !== '/' && request.url !== '/prototype.html') { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "frame-ancestors 'none'" });
  response.end(html);
}).listen(4317, '127.0.0.1', () => console.log('Markdown prototype ready: http://127.0.0.1:4317'));
