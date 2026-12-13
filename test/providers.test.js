import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.JEMO_WORKSPACE = mkdtempSync(join(tmpdir(), 'jemo-ws-'));
process.env.JEMO_DATA = mkdtempSync(join(tmpdir(), 'jemo-data-'));
const { promptTools, autoTools, parseCalls } = await import('../src/providers/prompttools.js');
const { failover } = await import('../src/providers/failover.js');
const { parseDdgHtml, parseDdgLite, parseRss, search } = await import('../src/tools/search.js');

const user = (t) => ({ role: 'user', content: [{ type: 'text', text: t }] });
const tools = [{ name: 'calculator', description: 'math', schema: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } }];

test('parseCalls handles fences, missing closing tag, trailing junk, several calls', () => {
  assert.deepEqual(parseCalls('x <tool_call>{"name":"a","arguments":{"q":1}}</tool_call>'), [{ name: 'a', input: { q: 1 } }]);
  assert.deepEqual(parseCalls('<tool_call>```json\n{"name":"a","arguments":{}}\n```</tool_call>').length, 1);
  assert.equal(parseCalls('<tool_call>{"name":"a","arguments":{"q":"z"}}').length, 1);
  assert.equal(parseCalls('<tool_call>{"name":"a","arguments":{}}</tool_call><tool_call>{"name":"b"}</tool_call>').length, 2);
  assert.equal(parseCalls('<tool_call>not json</tool_call>').length, 0);
  assert.equal(parseCalls('plain answer').length, 0);
});

test('promptTools turns text tool calls into tool_use, hides the tag from the stream, and renders history as text', async () => {
  let seen;
  const inner = { name: 'x', defaultModel: 'm', async chat(a) {
    seen = a;
    const t = 'Let me check. <tool_call>{"name":"calculator","arguments":{"expression":"2+2"}}</tool_call>';
    for (const ch of t.match(/.{1,5}/g)) a.onText(ch);
    return { content: [{ type: 'text', text: t }], stop: 'end', usage: {} };
  } };
  const p = promptTools(inner);
  let streamed = '';
  const r = await p.chat({ system: 'sys', tools, messages: [user('hi'), { role: 'assistant', content: [{ type: 'tool_use', id: '1', name: 'calculator', input: { expression: '1' } }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: '1', content: '1' }] }], onText: (t) => (streamed += t) });
  assert.equal(r.stop, 'tool_use');
  assert.equal(r.content[1].name, 'calculator');
  assert.deepEqual(r.content[1].input, { expression: '2+2' });
  assert.equal(streamed.trim(), 'Let me check.');
  assert.deepEqual(seen.tools, []);
  assert.match(seen.system, /calculator\(expression\*:string\)/);
  assert.match(seen.messages[2].content[0].text, /<tool_result name="calculator">/);
});

test('promptTools streams a normal answer through untouched', async () => {
  const inner = { name: 'x', async chat(a) { 'Hello there, friend!'.match(/.{1,4}/g).forEach((c) => a.onText(c)); return { content: [{ type: 'text', text: 'Hello there, friend!' }], stop: 'end' }; } };
  let s = '';
  const r = await promptTools(inner).chat({ system: '', tools, messages: [user('x')], onText: (t) => (s += t) });
  assert.equal(s, 'Hello there, friend!');
  assert.equal(r.stop, 'end');
});

test('autoTools falls back to the prompt protocol when the API rejects tools, and remembers', async () => {
  let calls = 0;
  const inner = { name: 'x', async chat(a) {
    calls++;
    if (a.tools.length) throw Object.assign(new Error('x error 400: tools are not supported'), { status: 400 });
    return { content: [{ type: 'text', text: '<tool_call>{"name":"calculator","arguments":{"expression":"1"}}</tool_call>' }], stop: 'end' };
  } };
  const p = autoTools(inner);
  const r = await p.chat({ system: '', tools, messages: [user('x')] });
  assert.equal(r.stop, 'tool_use');
  await p.chat({ system: '', tools, messages: [user('x')] });
  assert.equal(calls, 3); // 1 failed native + 2 prompt-mode, no more native attempts
});

test('failover moves to the next provider, skips a failed one, and does not retry after streaming', async () => {
  const bad = { chat: async () => { throw new Error('quota'); } }, good = { chat: async (a) => { a.onText?.('ok'); return { content: [{ type: 'text', text: 'ok' }], stop: 'end' }; } };
  let badCalls = 0; const bad2 = { chat: async () => { badCalls++; throw new Error('quota'); } };
  const f = failover([{ label: 'a', provider: bad2, model: '1' }, { label: 'b', provider: good, model: '2' }], { cooldownMs: 100000 });
  assert.equal((await f.chat({ messages: [] })).content[0].text, 'ok');
  await f.chat({ messages: [] });
  assert.equal(badCalls, 1);
  const mid = failover([{ label: 'a', provider: { chat: async (a) => { a.onText('par'); throw new Error('cut'); } }, model: '1' }, { label: 'b', provider: good, model: '2' }]);
  await assert.rejects(mid.chat({ messages: [], onText() {} }), /cut/);
  const allBad = failover([{ label: 'a', provider: bad, model: '1' }]);
  await assert.rejects(allBad.chat({ messages: [] }), /No AI model is available/);
  assert.equal(bad.chat.length, 0);
});

test('search parsers + fallback chain', async () => {
  const ddg = '<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa&amp;rut=1">Example <b>A</b></a><a class="result__snippet" href="x">Snippet one</a><a class="result__a" href="https://b.org/">B</a><a class="result__snippet">Snippet two</a>';
  const r = parseDdgHtml(ddg);
  assert.equal(r[0].url, 'https://example.com/a'); assert.equal(r[0].title, 'Example A'); assert.equal(r[0].snippet, 'Snippet one'); assert.equal(r.length, 2);
  const lite = "<a rel=\"nofollow\" href=\"//duckduckgo.com/l/?uddg=https%3A%2F%2Fl.com\" class='result-link'>Lite</a></td></tr><tr><td class='result-snippet'>Lite snippet</td>";
  assert.equal(parseDdgLite(lite)[0].url, 'https://l.com');
  const rss = '<rss><channel><item><title><![CDATA[Uganda Cranes win - BBC]]></title><link>https://n.com/1</link><pubDate>Mon</pubDate><source url="x">BBC</source></item></channel></rss>';
  assert.deepEqual(parseRss(rss)[0], { title: 'Uganda Cranes win - BBC', url: 'https://n.com/1', snippet: 'BBC · Mon' });
  const res = await search('q', 5, [['a', async () => { throw new Error('blocked'); }], ['b', async () => []], ['c', async () => [{ title: 'T', url: 'u', snippet: 's' }]]]);
  assert.equal(res.name, 'c');
  const none = await search('q', 5, [['a', async () => { throw new Error('blocked'); }]]);
  assert.equal(none.rows.length, 0); assert.match(none.errors[0], /blocked/);
});

test('server locks out an IP after repeated wrong tokens', async () => {
  const { createServer } = await import('../src/server.js');
  const server = await createServer({ provider: { name: 'x' }, model: 'm' }, 'good-token');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let last;
  for (let i = 0; i < 13; i++) last = (await fetch(base + '/api/info', { headers: { authorization: 'Bearer bad' } })).status;
  assert.equal(last, 429);
  assert.equal((await fetch(base + '/api/info', { headers: { authorization: 'Bearer good-token' } })).status, 429); // locked even with the right token
  server.close(); server.closeAllConnections();
});
