import { spawn } from 'node:child_process';

/**
 * Minimal Model Context Protocol client (JSON-RPC 2.0) over stdio or streamable HTTP.
 * Any MCP server (Gmail, Google Drive, Notion, Postgres, Playwright, filesystem…) becomes Jemo tools.
 */
export class McpClient {
  constructor(name, spec) { this.name = name; this.spec = spec; this.id = 0; this.pending = new Map(); this.buf = ''; this.session = null; }

  async start() {
    if (this.spec.url) this.http = true;
    else {
      this.proc = spawn(this.spec.command, this.spec.args || [], { env: { ...process.env, ...(this.spec.env || {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
      this.proc.stdout.on('data', (d) => this.onData(d));
      this.proc.stderr.on('data', () => {});
      this.proc.on('exit', () => { for (const p of this.pending.values()) p.reject(new Error(`MCP server ${this.name} exited`)); this.pending.clear(); });
      this.proc.on('error', (e) => { for (const p of this.pending.values()) p.reject(e); });
    }
    await this.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'jemo-ai', version: '1.0.0' } }, 15000);
    await this.notify('notifications/initialized');
    return this;
  }

  onData(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      if (line) this.onMessage(line);
    }
  }
  onMessage(line) {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.id !== undefined && this.pending.has(m.id) && (m.result !== undefined || m.error)) {
      const p = this.pending.get(m.id); this.pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message || 'MCP error')) : p.resolve(m.result);
    }
  }

  async send(msg, expect, timeoutMs) {
    if (this.http) return this.sendHttp(msg, expect, timeoutMs);
    return new Promise((resolve, reject) => {
      if (expect) {
        const t = setTimeout(() => { this.pending.delete(msg.id); reject(new Error(`MCP ${this.name}: ${msg.method} timed out`)); }, timeoutMs);
        this.pending.set(msg.id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      }
      this.proc.stdin.write(JSON.stringify(msg) + '\n');
      if (!expect) resolve();
    });
  }
  async sendHttp(msg, expect, timeoutMs) {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(this.spec.headers || {}) };
    if (this.session) headers['mcp-session-id'] = this.session;
    const res = await fetch(this.spec.url, { method: 'POST', headers, body: JSON.stringify(msg), signal: AbortSignal.timeout(timeoutMs) });
    const sid = res.headers.get('mcp-session-id'); if (sid) this.session = sid;
    if (!expect) return;
    if (!res.ok) throw new Error(`MCP ${this.name} HTTP ${res.status}`);
    const text = await res.text();
    const payloads = /event-stream/.test(res.headers.get('content-type') || '')
      ? text.split(/\n\n/).map((b) => b.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('')).filter(Boolean)
      : [text];
    for (const p of payloads) { let m; try { m = JSON.parse(p); } catch { continue; } if (m.id === msg.id) { if (m.error) throw new Error(m.error.message); return m.result; } }
    throw new Error(`MCP ${this.name}: no response to ${msg.method}`);
  }

  request(method, params, timeoutMs = 60000) { return this.send({ jsonrpc: '2.0', id: ++this.id, method, params }, true, timeoutMs); }
  notify(method, params) { return this.send({ jsonrpc: '2.0', method, params }, false); }

  async listTools() { return (await this.request('tools/list', {})).tools || []; }
  async callTool(name, args) {
    const r = await this.request('tools/call', { name, arguments: args }, 120000);
    const text = (r.content || []).map((c) => c.type === 'text' ? c.text : `[${c.type}]`).join('\n');
    if (r.isError) throw new Error(text || 'Tool failed');
    return text;
  }
  stop() { try { this.proc?.kill(); } catch {} }
}
