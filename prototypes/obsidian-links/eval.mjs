// Throwaway bridge to the isolated Obsidian renderer; no external packages.
import { readFile } from 'node:fs/promises';
const pages = await (await fetch('http://127.0.0.1:19233/json/list')).json();
const page = pages.find(p => p.type === 'page' && p.url.startsWith('app://obsidian.md/'));
if (!page) throw new Error('Isolated Obsidian renderer not available');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
const expression = process.argv[2] === '--file' ? await readFile(process.argv[3], 'utf8') : process.argv[2];
const timeout = setTimeout(() => { console.error('Evaluation timed out'); process.exit(1); }, 60000);
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id !== 1) return;
  clearTimeout(timeout);
  ws.close();
  if (message.error || message.result.exceptionDetails) {
    console.error(JSON.stringify(message, null, 2));
    process.exitCode = 1;
  } else console.log(JSON.stringify(message.result.result.value, null, 2));
};
ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
