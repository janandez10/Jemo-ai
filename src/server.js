import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { createJemo } from './runtime.js';
import { startScheduler } from './scheduler.js';
import { startTelegram } from './channels/telegram.js';

const INDEX = fileURLToPath(new URL('../web/index.html', import.meta.url));
const MAX_BODY = 12_000_000; // chat with a few images

export async function createServer(jemo, token) {
  const approvals = new Map(); // id -> resolve
  const hits = new Map();
  const fails = new Map();
  // Behind a reverse proxy (Render, Cloudflare…) set TRUST_PROXY=true so limits apply per real client, not per proxy.
  const ipOf = (req) => (process.env.TRUST_PROXY === 'true' && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;

  const ok = (given) => {
    if (!given) return false;
    const a = Buffer.from(given), b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const limited = (ip) => { // 120 req/min per IP; 10 failed logins/min
    const k = ip, now = Date.now(); const h = (hits.get(k) || []).filter((t) => now - t < 60000); h.push(now); hits.set(k, h); return h.length > 120;
  };
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const body = (req) => new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(Object.assign(new Error('Body too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}); } catch { reject(Object.assign(new Error('Bad JSON'), { code: 400 })); } });
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'" });
        return res.end(readFileSync(INDEX));
      }
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      if (!url.pathname.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
      if (limited(ipOf(req))) return json(res, 429, { error: 'Too many requests' });
      if ((fails.get(ipOf(req)) || []).filter((t) => Date.now() - t < 600000).length > 10) return json(res, 429, { error: 'Too many failed attempts — wait 10 minutes' });
      const given = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      if (!ok(given)) {
        const ip = ipOf(req), now = Date.now();
        const f = (fails.get(ip) || []).filter((t) => now - t < 600000); f.push(now); fails.set(ip, f);
        return json(res, f.length > 10 ? 429 : 401, { error: f.length > 10 ? 'Too many failed attempts — wait 10 minutes' : 'Unauthorized' });
      }
      const p = url.pathname, m = req.method;

      if (p === '/api/info' && m === 'GET') return json(res, 200, { name: config.name, owner: config.owner, provider: jemo.provider.name, model: jemo.model, shell: config.allowShell });

      if (p === '/api/chat' && m === 'POST') {
        const b = await body(req);
        const text = String(b.message || '').trim();
        const images = Array.isArray(b.images) ? b.images.slice(0, 4).filter((i) => /^image\/(png|jpe?g|gif|webp)$/.test(i.mime) && typeof i.data === 'string') : [];
        if (!text && !images.length) return json(res, 400, { error: 'Empty message' });
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        const send = (e) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`); };
        const ac = new AbortController();
        res.on('close', () => ac.abort());
        const mine = new Set();
        try {
          await jemo.chat({
            conv: b.conv, signal: ac.signal, emit: send,
            input: [...images.map((i) => ({ type: 'image', mime: i.mime, data: i.data })), { type: 'text', text: text || 'See image.' }],
            approve: (a) => new Promise((resolve) => {
              const id = randomUUID(); mine.add(id);
              const timer = setTimeout(() => { if (approvals.delete(id)) resolve(false); }, 300000);
              timer.unref();
              approvals.set(id, (v) => { clearTimeout(timer); resolve(v); });
              send({ type: 'approval', id, name: a.name, input: a.input });
            }),
          });
        } catch (e) { send({ type: 'error', text: e.message }); }
        for (const id of mine) { approvals.get(id)?.(false); approvals.delete(id); }
        return res.end();
      }
      if (p === '/api/approve' && m === 'POST') { const b = await body(req); const r = approvals.get(b.id); if (!r) return json(res, 404, { error: 'Expired' }); approvals.delete(b.id); r(!!b.allow); return json(res, 200, { ok: true }); }
      if (p === '/api/stop' && m === 'POST') { jemo.stop((await body(req)).conv); return json(res, 200, { ok: true }); }

      if (p === '/api/conversations' && m === 'GET') return json(res, 200, jemo.store.listConversations());
      let mt;
      if ((mt = /^\/api\/conversations\/([\w-]+)$/.exec(p))) {
        if (m === 'GET') return json(res, 200, jemo.store.messages(mt[1]));
        if (m === 'DELETE') { jemo.store.deleteConversation(mt[1]); return json(res, 200, { ok: true }); }
      }
      if (p === '/api/memories' && m === 'GET') return json(res, 200, jemo.store.allMemories());
      if (p === '/api/memories' && m === 'POST') { const b = await body(req); if (!b.text) return json(res, 400, { error: 'text required' }); return json(res, 200, { id: jemo.store.remember(String(b.text).slice(0, 2000), b.tags || '') }); }
      if ((mt = /^\/api\/memories\/([\w-]+)$/.exec(p)) && m === 'DELETE') return json(res, 200, { ok: jemo.store.forget(mt[1]) });
      if (p === '/api/tasks' && m === 'GET') return json(res, 200, jemo.store.tasks());
      if ((mt = /^\/api\/tasks\/([\w-]+)$/.exec(p)) && m === 'DELETE') return json(res, 200, { ok: jemo.store.removeTask(mt[1]) });
      if (p === '/api/tools' && m === 'GET') return json(res, 200, jemo.registry.list().map((t) => ({ name: t.name, description: t.description, risk: typeof t.risk === 'function' ? 'varies' : t.risk })));
      if (p === '/api/connectors' && m === 'GET') return json(res, 200, jemo.connectors.status);
      if (p === '/api/connectors/mcp' && m === 'POST') {
        const b = await body(req);
        if (!/^[\w-]{1,40}$/.test(b.name || '') || !(b.spec?.command || b.spec?.url)) return json(res, 400, { error: 'name and spec.command|spec.url required' });
        if (b.spec.command && !config.allowShell) return json(res, 403, { error: 'Starting local MCP servers from the API needs JEMO_ALLOW_SHELL=true' });
        await jemo.connectors.addMcp(b.name, b.spec);
        return json(res, 200, jemo.connectors.status.filter((s) => s.name === `mcp:${b.name}`).at(-1));
      }
      if (p === '/api/audit' && m === 'GET') return json(res, 200, jemo.store.auditLog(200));
      return json(res, 404, { error: 'Not found' });
    } catch (e) {
      if (!res.headersSent) json(res, e.code === 413 || e.code === 400 ? e.code : 500, { error: e.message });
      else res.end();
    }
  });
  return server;
}

// ── entry point ────────────────────────────────────────────────
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let token = config.token;
  if (!token || token === 'change-me-to-a-long-random-string') { token = randomBytes(24).toString('hex'); console.log(`\nNo JEMO_TOKEN set — generated one for this run:\n  ${token}\n(set JEMO_TOKEN in .env to keep it)\n`); }
  const jemo = await createJemo();
  const server = await createServer(jemo, token);
  startScheduler(jemo);
  startTelegram(jemo);
  server.listen(config.port, config.host, () => {
    console.log(`${config.name} (${jemo.provider.name}/${jemo.model}) → http://${config.host}:${config.port}`);
    for (const s of jemo.connectors.status) console.log(`  ${s.ok ? '✓' : '✗'} ${s.name}${s.ok ? ` (${s.tools.length} tools)` : ' — ' + s.error}`);
  });
  const bye = () => { server.close(); jemo.close(); process.exit(0); };
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
}
