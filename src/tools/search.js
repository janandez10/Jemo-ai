import { safeFetch, htmlToText } from './safe-fetch.js';
import { str, obj } from './registry.js';
import { config } from '../config.js';

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36 JemoAI';
const J = async (url, opts = {}) => JSON.parse((await safeFetch(url, { headers: { 'user-agent': UA, accept: 'application/json', ...(opts.headers || {}) }, ...opts })).text);
const fmt = (rows) => rows.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet || ''}`).join('\n');

/* ── parsers (exported for tests) ───────────────────────────── */
export function parseDdgHtml(html, max = 8) {
  const out = [];
  const parts = html.split(/(?=<a[^>]+class="result__a")/).filter((p) => /^<a[^>]+class="result__a"/.test(p));
  for (const part of parts) {
    if (out.length >= max) break;
    const a = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(part);
    if (!a) continue;
    let url = a[1].replace(/&amp;/g, '&'); const u = /uddg=([^&]+)/.exec(url); if (u) url = decodeURIComponent(u[1]);
    if (url.startsWith('//')) url = 'https:' + url;
    const sn = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(part);
    out.push({ title: htmlToText(a[2]), url, snippet: sn ? htmlToText(sn[1]) : '' });
  }
  return out;
}
export function parseDdgLite(html, max = 8) {
  const out = [];
  const re = /<a[^>]+href="([^"]+)"[^>]*class='result-link'[^>]*>([\s\S]*?)<\/a>[\s\S]*?class='result-snippet'[^>]*>([\s\S]*?)<\/td>/g;
  let m;
  while ((m = re.exec(html)) && out.length < max) {
    let url = m[1]; const u = /uddg=([^&]+)/.exec(url); if (u) url = decodeURIComponent(u[1]);
    out.push({ title: htmlToText(m[2]), url, snippet: htmlToText(m[3]) });
  }
  return out;
}
export function parseRss(xml, max = 8) {
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/g; let m;
  const tag = (s, t) => { const r = new RegExp(`<${t}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${t}>`).exec(s); return r ? htmlToText(r[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')) : ''; };
  while ((m = re.exec(xml)) && items.length < max) items.push({ title: tag(m[1], 'title'), url: tag(m[1], 'link'), snippet: [tag(m[1], 'source'), tag(m[1], 'pubDate')].filter(Boolean).join(' · ') });
  return items;
}

/* ── search backends, tried in order until one returns results ── */
const backends = [
  ['searxng', async (q, n) => { if (!config.searxngUrl) return null; const j = await J(`${config.searxngUrl.replace(/\/$/, '')}/search?format=json&q=${encodeURIComponent(q)}`, { allowPrivate: true }); return j.results.slice(0, n).map((r) => ({ title: r.title, url: r.url, snippet: r.content })); }],
  ['tavily', async (q, n) => { if (!config.tavilyKey) return null; const r = await safeFetch('https://api.tavily.com/search', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${config.tavilyKey}` }, body: JSON.stringify({ query: q, max_results: n }) }); return JSON.parse(r.text).results.map((x) => ({ title: x.title, url: x.url, snippet: x.content?.slice(0, 300) })); }],
  ['brave', async (q, n) => { if (!config.braveKey) return null; const j = await J(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=${n}`, { headers: { 'x-subscription-token': config.braveKey } }); return (j.web?.results || []).map((r) => ({ title: r.title, url: r.url, snippet: htmlToText(r.description || '') })); }],
  ['duckduckgo', async (q, n) => parseDdgHtml((await safeFetch('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q), { headers: { 'user-agent': UA } })).text, n)],
  ['duckduckgo-lite', async (q, n) => parseDdgLite((await safeFetch('https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(q), { headers: { 'user-agent': UA } })).text, n)],
  ['wikipedia', async (q, n) => (await J(`https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=${n}&srsearch=${encodeURIComponent(q)}`)).query.search.map((r) => ({ title: r.title, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`, snippet: htmlToText(r.snippet) }))],
];

export async function search(query, max = 8, list = backends) {
  const errors = [];
  for (const [name, fn] of list) {
    try { const rows = await fn(query, max); if (rows?.length) return { name, rows }; if (rows) errors.push(`${name}: no results`); } catch (e) { errors.push(`${name}: ${e.message.slice(0, 80)}`); }
  }
  return { name: 'none', rows: [], errors };
}

export const searchTools = [
  { name: 'web_search', description: 'Search the live web. Returns titles, URLs and snippets. ALWAYS use this (then web_fetch the best 1-3 results) for current events, prices, people, places, sports, versions, laws, or anything you are not certain about.',
    schema: obj({ query: str('Search query — be specific, include names/years'), max_results: { type: 'integer', description: 'Default 8' } }, ['query']),
    async run({ query, max_results = 8 }) {
      const r = await search(query, Math.min(15, max_results));
      return r.rows.length ? `(source: ${r.name})\n${fmt(r.rows)}` : `No results found (${r.errors.join('; ')}). Try different keywords or web_fetch a known URL.`;
    } },
  { name: 'news_search', description: 'Latest news headlines about a topic (Google News). Use for "what is happening with…", sports results, politics, business.',
    schema: obj({ query: str('Topic'), country: str('2-letter country code, default UG') }, ['query']),
    async run({ query, country = 'UG' }) {
      const r = await safeFetch(`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-${country}&gl=${country}&ceid=${country}:en`, { headers: { 'user-agent': UA } });
      const rows = parseRss(r.text, 10);
      return rows.length ? fmt(rows) : 'No news found.';
    } },
  { name: 'wikipedia', description: 'Get the Wikipedia summary of a topic (reliable background facts). Pass the article title or a search phrase.',
    schema: obj({ topic: str('Article title or topic'), lang: str('Language code, default en') }, ['topic']),
    async run({ topic, lang = 'en' }) {
      const l = /^[a-z]{2,3}$/.test(lang) ? lang : 'en';
      const s = await J(`https://${l}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=1&srsearch=${encodeURIComponent(topic)}`);
      const title = s.query.search[0]?.title; if (!title) return 'No Wikipedia article found.';
      const j = await J(`https://${l}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
      return `${j.title}${j.description ? ` — ${j.description}` : ''}\n${j.extract}\n${j.content_urls?.desktop?.page || ''}`;
    } },
  { name: 'weather', description: 'Current weather and 3-day forecast for any city (Open-Meteo).',
    schema: obj({ city: str('City name, e.g. Kampala') }, ['city']),
    async run({ city }) {
      const g = (await J(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`)).results?.[0];
      if (!g) return `Could not find "${city}".`;
      const w = await J(`https://api.open-meteo.com/v1/forecast?latitude=${g.latitude}&longitude=${g.longitude}&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto&forecast_days=3`);
      const c = w.current, d = w.daily;
      return `${g.name}, ${g.country} — now ${c.temperature_2m}°C, humidity ${c.relative_humidity_2m}%, wind ${c.wind_speed_10m} km/h, rain ${c.precipitation} mm (WMO code ${c.weather_code})\n` + d.time.map((t, i) => `${t}: ${d.temperature_2m_min[i]}–${d.temperature_2m_max[i]}°C, rain ${d.precipitation_sum[i]} mm`).join('\n');
    } },
  { name: 'exchange_rate', description: 'Live currency conversion (e.g. USD to UGX).',
    schema: obj({ from: str('Currency code, e.g. USD'), to: str('Currency code, e.g. UGX'), amount: { type: 'number' } }, ['from', 'to']),
    async run({ from, to, amount = 1 }) {
      const j = await J(`https://open.er-api.com/v6/latest/${encodeURIComponent(String(from).toUpperCase())}`);
      const r = j.rates?.[String(to).toUpperCase()]; if (!r) throw new Error('Unknown currency');
      return `${amount} ${from.toUpperCase()} = ${(amount * r).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${to.toUpperCase()} (rate ${r}, updated ${j.time_last_update_utc})`;
    } },
];
