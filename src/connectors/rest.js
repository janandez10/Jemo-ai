import { safeFetch } from '../tools/safe-fetch.js';
import { obj } from '../tools/registry.js';

/**
 * Generic REST connector — connect ANY HTTP API without code, from connectors.json:
 * { "rest": { "weather": { "baseUrl": "https://api.example.com", "headers": {"Authorization":"Bearer ${WEATHER_KEY}"},
 *     "endpoints": [{ "name":"forecast", "method":"GET", "path":"/forecast/{city}", "description":"…",
 *                     "params": { "city": {"type":"string","in":"path"}, "days": {"type":"integer","in":"query"} } }] } } }
 */
export function restTools(name, spec) {
  const interp = (s) => String(s).replace(/\$\{(\w+)\}/g, (_, k) => process.env[k] ?? '');
  return (spec.endpoints || []).map((ep) => ({
    name: `${name}_${ep.name}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
    description: ep.description || `${ep.method || 'GET'} ${ep.path}`,
    risk: (ep.method || 'GET') === 'GET' ? 'low' : 'high',
    schema: obj(Object.fromEntries(Object.entries(ep.params || {}).map(([k, v]) => [k, { type: v.type || 'string', description: v.description || '' }])), Object.entries(ep.params || {}).filter(([, v]) => v.required).map(([k]) => k)),
    async run(input) {
      let path = ep.path; const query = new URLSearchParams(); const body = {};
      for (const [k, p] of Object.entries(ep.params || {})) {
        if (input[k] === undefined) continue;
        if (p.in === 'path') path = path.replace(`{${k}}`, encodeURIComponent(input[k]));
        else if (p.in === 'body') body[k] = input[k];
        else query.set(k, input[k]);
      }
      const headers = Object.fromEntries(Object.entries(spec.headers || {}).map(([k, v]) => [k, interp(v)]));
      const hasBody = Object.keys(body).length > 0;
      if (hasBody) headers['content-type'] = 'application/json';
      const url = interp(spec.baseUrl).replace(/\/$/, '') + path + (query.size ? `?${query}` : '');
      const r = await safeFetch(url, { method: ep.method || 'GET', headers, body: hasBody ? JSON.stringify(body) : undefined, allowPrivate: !!spec.allowPrivate });
      return `[${r.status}]\n${r.text.slice(0, 20000)}`;
    },
  }));
}
