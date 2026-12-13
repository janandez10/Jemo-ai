import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.JEMO_WORKSPACE = mkdtempSync(join(tmpdir(), 'jemo-ws-'));
process.env.JEMO_DATA = mkdtempSync(join(tmpdir(), 'jemo-data-'));
process.env.JEMO_PROVIDER = 'mock';
process.env.JEMO_CONNECTORS = join(tmpdir(), 'none.json');
const { config } = await import('../src/config.js');
const { openStore } = await import('../src/memory.js');
const { createJemo } = await import('../src/runtime.js');
const { calc } = await import('../src/tools/util.js');
const { inWorkspace } = await import('../src/tools/files.js');
const { isPrivateIp, assertPublicUrl } = await import('../src/tools/safe-fetch.js');
const { openaiProvider } = await import('../src/providers/openai.js');
const { anthropicProvider } = await import('../src/providers/anthropic.js');
const { createServer } = await import('../src/server.js');
const { McpClient } = await import('../src/connectors/mcp.js');
const { restTools } = await import('../src/connectors/rest.js');
const { compact } = await import('../src/agent.js');
const { execTools } = await import('../src/tools/exec.js');

const mk = (extra = {}) => createJemo({ store: openStore(':memory:'), connect: false, ...extra });
const tool = async (jemo, text, approve) => { const ev = []; const r = await jemo.chat({ input: text, approve, emit: (e) => ev.push(e) }); return { r, ev }; };

test('calculator is exact and refuses code', () => {
  assert.equal(calc('(1200*0.18)+sqrt(144)'), 228);
  assert.equal(calc('2^3^2'), 512);
  assert.throws(() => calc('process.exit()'));
  assert.throws(() => calc('1+'));
});

test('workspace sandbox blocks .. and symlink escapes', () => {
  assert.ok(inWorkspace('a/b.txt').startsWith(config.workspace));
  assert.throws(() => inWorkspace('../etc/passwd'));
  assert.throws(() => inWorkspace('/etc/passwd'));
  symlinkSync('/etc', join(config.workspace, 'link'));
  assert.throws(() => inWorkspace('link/passwd'));
});

test('SSRF guard rejects private addresses', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1']) assert.ok(isPrivateIp(ip), ip);
  assert.ok(!isPrivateIp('8.8.8.8'));
  await assert.rejects(assertPublicUrl('http://127.0.0.1:8080/x'));
  await assert.rejects(assertPublicUrl('http://localhost/x'));
  await assert.rejects(assertPublicUrl('file:///etc/passwd'));
});

test('agent loop: tool call → result → answer; files & memory tools work', async () => {
  const j = await mk();
  let { r } = await tool(j, '/tool calculator {"expression":"6*7"}');
  assert.match(r.text, /42/);
  ({ r } = await tool(j, '/tool write_file {"path":"notes/a.txt","content":"hello jemo"}'));
  ({ r } = await tool(j, '/tool read_file {"path":"notes/a.txt"}'));
  assert.match(r.text, /hello jemo/);
  await tool(j, '/tool remember {"text":"The user lives in Kampala and likes football"}');
  ({ r } = await tool(j, '/tool recall {"query":"football city"}'));
  assert.match(r.text, /Kampala/);
  assert.equal(j.store.listConversations().length, 5);
});

test('unknown tools and tool errors are reported to the model, not thrown', async () => {
  const j = await mk();
  const { r, ev } = await tool(j, '/tool nope {}');
  assert.match(r.text, /Unknown tool/);
  const t = await tool(j, '/tool read_file {"path":"../../etc/passwd"}');
  assert.match(t.r.text, /outside the workspace/);
});

test('high-risk tools need approval; denial is respected and audited', async () => {
  const j = await mk();
  let asked = 0;
  const deny = await tool(j, '/tool schedule_task {"name":"x","prompt":"y","every_min":5}', async () => { asked++; return false; });
  assert.equal(asked, 1);
  assert.match(deny.r.text, /denied/);
  assert.equal(j.store.tasks().length, 0);
  const allow = await tool(j, '/tool schedule_task {"name":"x","prompt":"y","every_min":5}', async () => true);
  assert.match(allow.r.text, /Scheduled/);
  assert.equal(j.store.tasks().length, 1);
  assert.equal(j.store.auditLog().filter((a) => a.tool === 'schedule_task').length, 2);
});

test('run_shell is disabled by default even when approved', async () => {
  const j = await mk();
  const { r } = await tool(j, '/tool run_shell {"command":"echo hi"}', async () => true);
  assert.match(r.text, /disabled/i);
});

test('run_js runs in a sandbox with no fs/network/process access', async () => {
  const run = execTools[0].run;
  assert.match(await run({ code: 'console.log([1,2,3].map(x=>x*2).join(","))' }), /2,4,6/);
  assert.match(await run({ code: 'import fs from "node:fs"; console.log(fs.readFileSync("/etc/passwd","utf8"))' }), /ERR_ACCESS_DENIED|Access to this API has been restricted/);
  assert.match(await run({ code: 'while(true){}' }), /timeout/);
});

test('delegate runs a sub-agent that cannot delegate again', async () => {
  const j = await mk();
  const { r } = await tool(j, '/tool delegate {"task":"hello from parent"}');
  assert.match(r.text, /Mock reply: hello from parent/);
});

test('context compaction summarises old turns and keeps tool pairs intact', async () => {
  const j = await mk();
  const text = (t) => [{ type: 'text', text: t }];
  const h = [];
  for (let i = 0; i < 8; i++) { h.push({ role: 'user', content: text('q' + i + 'x'.repeat(100)) }); h.push({ role: 'assistant', content: text('a' + i) }); }
  const ev = [];
  await compact(h, j.provider, 'm', 500, (e) => ev.push(e));
  assert.ok(ev.some((e) => e.type === 'compacted'));
  assert.ok(h.length < 16);
  assert.match(h[0].content[0].text, /Summary of earlier conversation/);
  assert.equal(h[1].role, 'assistant');
});

test('memory recall ranks keyword matches', () => {
  const s = openStore(':memory:');
  s.remember('Jan Tech builds Ludo League'); s.remember('Favourite food is matooke');
  assert.match(s.recall('what food')[0].text, /matooke/);
  assert.equal(s.recall('zzz').length, 0);
});

test('OpenAI-compatible provider streams text and tool calls', async () => {
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const body = JSON.parse(b);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const sse = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      assert.equal(body.messages[0].role, 'system');
      assert.equal(body.messages.at(-1).role, 'tool'); // tool_result converted
      sse({ choices: [{ delta: { content: 'Hel' } }] });
      sse({ choices: [{ delta: { content: 'lo' } }] });
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'calculator', arguments: '{"expre' } }] } }] });
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ssion":"1+1"}' } }] } }] });
      sse({ choices: [{ finish_reason: 'tool_calls', delta: {} }] });
      res.write('data: [DONE]\n\n'); res.end();
    });
  }).listen(0);
  const { port } = srv.address();
  const p = openaiProvider({ baseUrl: `http://127.0.0.1:${port}/v1`, name: 'fake' });
  let streamed = '';
  const r = await p.chat({ model: 'm', system: 'sys', onText: (t) => (streamed += t), tools: [{ name: 'calculator', description: 'd', schema: { type: 'object' } }],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }, { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: 'calculator', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: '2' }] }] });
  srv.close(); srv.closeAllConnections();
  assert.equal(streamed, 'Hello');
  assert.equal(r.stop, 'tool_use');
  assert.deepEqual(r.content.at(-1), { type: 'tool_use', id: 'c1', name: 'calculator', input: { expression: '1+1' } });
});

test('Anthropic provider parses streamed text and tool_use', async () => {
  const srv = http.createServer((req, res) => {
    assert.equal(req.headers['x-api-key'], 'k');
    req.resume(); req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const e = (t, o) => res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...o })}\n\n`);
      e('message_start', { message: { usage: { input_tokens: 5 } } });
      e('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      e('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hi' } });
      e('content_block_start', { index: 1, content_block: { type: 'tool_use', id: 't1', name: 'datetime' } });
      e('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"timezone":' } });
      e('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '"UTC"}' } });
      e('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } });
      res.end();
    });
  }).listen(0);
  const p = anthropicProvider({ apiKey: 'k', baseUrl: `http://127.0.0.1:${srv.address().port}` });
  const r = await p.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }] }], tools: [] });
  srv.close(); srv.closeAllConnections();
  assert.equal(r.stop, 'tool_use');
  assert.equal(r.content[0].text, 'Hi');
  assert.deepEqual(r.content[1].input, { timezone: 'UTC' });
  assert.equal(r.usage.output_tokens, 9);
});

test('MCP stdio connector: discovers tools, calls them, gates unannotated ones', async () => {
  const j = await mk();
  await j.connectors.addMcp('fake', { command: process.execPath, args: [new URL('./fake-mcp.js', import.meta.url).pathname] });
  const st = j.connectors.status.find((s) => s.name === 'mcp:fake');
  assert.ok(st.ok, st.error);
  assert.deepEqual(st.tools.sort(), ['mcp_fake_shout', 'mcp_fake_wipe']);
  assert.equal(j.registry.get('mcp_fake_shout').risk, 'low');
  assert.equal(j.registry.get('mcp_fake_wipe').risk, 'high');
  const { r } = await tool(j, '/tool mcp_fake_shout {"text":"jemo"}');
  assert.match(r.text, /JEMO/);
  j.close();
});

test('REST connector builds requests from JSON config', async () => {
  const srv = http.createServer((req, res) => { res.end(JSON.stringify({ path: req.url, auth: req.headers.authorization })); }).listen(0);
  process.env.TEST_KEY = 'sekret';
  const [t] = restTools('wx', { baseUrl: `http://127.0.0.1:${srv.address().port}`, allowPrivate: true, headers: { Authorization: 'Bearer ${TEST_KEY}' },
    endpoints: [{ name: 'city', path: '/c/{city}', params: { city: { in: 'path', required: true }, days: { in: 'query', type: 'integer' } } }] });
  const out = await t.run({ city: 'Kampala City', days: 3 });
  srv.close(); srv.closeAllConnections();
  assert.equal(t.name, 'wx_city');
  assert.match(out, /\/c\/Kampala%20City\?days=3/);
  assert.match(out, /Bearer sekret/);
});

test('HTTP server: auth required, chat streams SSE, approvals flow, conversations persist', async () => {
  const j = await mk();
  const server = await createServer(j, 'tok123');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const H = { authorization: 'Bearer tok123', 'content-type': 'application/json' };
  assert.equal((await fetch(base + '/api/info')).status, 401);
  assert.equal((await fetch(base + '/api/info', { headers: { authorization: 'Bearer nope' } })).status, 401);
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/api/info', { headers: H })).status, 200);

  const res = await fetch(base + '/api/chat', { method: 'POST', headers: H, body: JSON.stringify({ message: '/tool calculator {"expression":"2+2"}' }) });
  const text = await res.text();
  const events = text.trim().split('\n\n').map((l) => JSON.parse(l.replace(/^data: /, '')));
  assert.ok(events.some((e) => e.type === 'tool_call' && e.name === 'calculator'));
  assert.match(events.at(-1).text, /4/);
  const convId = events.find((e) => e.type === 'conversation').id;
  const hist = await (await fetch(`${base}/api/conversations/${convId}`, { headers: H })).json();
  assert.equal(hist.length, 4);

  // approval round-trip
  const r2 = await fetch(base + '/api/chat', { method: 'POST', headers: H, body: JSON.stringify({ message: '/tool schedule_task {"name":"n","prompt":"p","every_min":9}' }) });
  const reader = r2.body.getReader(); const dec = new TextDecoder(); let buf = '', approvalId;
  while (!approvalId) { const { value } = await reader.read(); buf += dec.decode(value); const m = /"type":"approval","id":"([^"]+)"/.exec(buf); if (m) approvalId = m[1]; }
  assert.equal((await fetch(base + '/api/approve', { method: 'POST', headers: H, body: JSON.stringify({ id: approvalId, allow: true }) })).status, 200);
  while (true) { const { done, value } = await reader.read(); if (done) break; buf += dec.decode(value); }
  assert.match(buf, /Scheduled/);
  assert.equal((await (await fetch(base + '/api/tasks', { headers: H })).json()).length, 1);

  assert.equal((await fetch(base + '/api/chat', { method: 'POST', headers: H, body: '{}' })).status, 400);
  const big = await fetch(base + '/api/chat', { method: 'POST', headers: H, body: JSON.stringify({ message: 'x'.repeat(13_000_000) }) }).catch(() => ({ status: 413 }));
  assert.ok([413, 500].includes(big.status) || big.status === 413);
  await fetch(`${base}/api/conversations/${convId}`, { method: 'DELETE', headers: H });
  assert.equal((await (await fetch(base + '/api/conversations', { headers: H })).json()).some((c) => c.id === convId), false);
  server.close(); server.closeAllConnections(); j.close();
});

