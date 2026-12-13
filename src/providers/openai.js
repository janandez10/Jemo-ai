import { sse, fetchRetry } from './sse.js';

/**
 * OpenAI-compatible Chat Completions: OpenAI, Ollama, OpenRouter, Groq, LM Studio, vLLM, Together…
 * Lets Jemo run on free / local open models.
 */
export function openaiProvider({ apiKey = '', baseUrl, name = 'openai', defaultModel = 'gpt-4o-mini' }) {
  return {
    name, defaultModel,
    async chat({ model, system, messages, tools = [], maxTokens = 4096, temperature = 0.3, onText, signal }) {
      const body = { model, stream: true, max_tokens: maxTokens, temperature, messages: toOpenAI(system, messages), stream_options: { include_usage: true } };
      if (tools.length) body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
      const headers = { 'content-type': 'application/json' };
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      const res = await fetchRetry(`${baseUrl.replace(/\/$/, '')}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal }, name);
      let text = '', finish = 'stop', usage = {};
      const calls = [];
      for await (const { data } of sse(res)) {
        if (data === '[DONE]') break;
        let ev; try { ev = JSON.parse(data); } catch { continue; }
        if (ev.usage) usage = { input_tokens: ev.usage.prompt_tokens, output_tokens: ev.usage.completion_tokens };
        const ch = ev.choices?.[0];
        if (!ch) continue;
        if (ch.delta?.content) { text += ch.delta.content; onText?.(ch.delta.content); }
        for (const tc of ch.delta?.tool_calls || []) {
          const c = (calls[tc.index ?? 0] ||= { id: '', name: '', args: '' });
          if (tc.id) c.id = tc.id;
          if (tc.function?.name) c.name += tc.function.name;
          if (tc.function?.arguments) c.args += tc.function.arguments;
        }
        if (ch.finish_reason) finish = ch.finish_reason;
      }
      const content = [];
      if (text) content.push({ type: 'text', text });
      calls.filter(Boolean).forEach((c, i) => {
        let input = {}; try { input = c.args ? JSON.parse(c.args) : {}; } catch {}
        content.push({ type: 'tool_use', id: c.id || `call_${Date.now()}_${i}`, name: c.name, input });
      });
      const hasTools = content.some((b) => b.type === 'tool_use');
      return { content, stop: hasTools ? 'tool_use' : finish === 'length' ? 'length' : 'end', usage };
    },
  };
}

function toOpenAI(system, messages) {
  const out = system ? [{ role: 'system', content: system }] : [];
  for (const m of messages) {
    if (m.role === 'assistant') {
      const text = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const calls = m.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
      const msg = { role: 'assistant', content: text || null };
      if (calls.length) msg.tool_calls = calls;
      out.push(msg);
    } else {
      const results = m.content.filter((b) => b.type === 'tool_result');
      for (const r of results) out.push({ role: 'tool', tool_call_id: r.tool_use_id, content: typeof r.content === 'string' ? r.content : JSON.stringify(r.content) });
      const rest = m.content.filter((b) => b.type !== 'tool_result');
      if (rest.length) {
        const parts = rest.map((b) => b.type === 'image'
          ? { type: 'image_url', image_url: { url: `data:${b.mime};base64,${b.data}` } }
          : { type: 'text', text: b.text });
        out.push({ role: 'user', content: parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts });
      }
    }
  }
  return out;
}
