import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const hash = value => `'sha256-${createHash('sha256').update(value).digest('base64')}'`;
createServer(async (req, res) => {
  if (!['GET', 'HEAD'].includes(req.method) || !['/', '/recovery.html'].includes(req.url)) {
    res.writeHead(404); res.end(); return;
  }
  try {
    const html = await readFile(new URL('./recovery.html', import.meta.url), 'utf8');
    const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => hash(m[1]));
    const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => hash(m[1]));
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': `default-src 'none'; script-src ${scripts.join(' ')}; style-src ${styles.join(' ')}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    });
    res.end(req.method === 'HEAD' ? undefined : html);
  } catch {
    res.writeHead(500); res.end('Prototype unavailable');
  }
}).listen(43130, '127.0.0.1', () => console.log('Mail prototype listening on http://127.0.0.1:43130'));
