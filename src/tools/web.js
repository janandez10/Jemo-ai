import { safeFetch, htmlToText } from './safe-fetch.js';
import { str, obj } from './registry.js';

export const webTools = [
  { name: 'web_fetch', description: 'Fetch a public web page and return readable text (HTML is converted to text). Private/internal addresses are blocked.',
    schema: obj({ url: str('http(s) URL'), max_chars: { type: 'integer', description: 'Default 20000' } }, ['url']),
    async run({ url, max_chars = 20000 }) {
      const r = await safeFetch(url, { headers: { 'user-agent': 'Mozilla/5.0 JemoAI' } });
      const ct = r.headers.get('content-type') || '';
      const text = /html/i.test(ct) ? htmlToText(r.text) : r.text;
      return `[${r.status}] ${r.url}\n` + (text.length > max_chars ? text.slice(0, max_chars) + '\n…[truncated]' : text);
    } },
  { name: 'http_request', description: 'Make an HTTP request (GET/POST/PUT/PATCH/DELETE) to a public API. Non-GET requests need approval.',
    schema: obj({ url: str('URL'), method: str('HTTP method', { enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }), headers: { type: 'object' }, body: { type: ['string', 'object'] } }, ['url']),
    risk: (input) => ((input.method || 'GET') === 'GET' ? 'low' : 'high'),
    async run({ url, method = 'GET', headers = {}, body }) {
      const isObj = body && typeof body === 'object';
      const r = await safeFetch(url, { method, headers: { ...(isObj ? { 'content-type': 'application/json' } : {}), ...headers }, body: isObj ? JSON.stringify(body) : body });
      return `[${r.status}]\n` + r.text.slice(0, 20000);
    } },
];
