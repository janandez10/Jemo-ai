import { sse, fetchRetry } from './sse.js';

/** Claude via the Messages API (streaming, tool use, images). */
export function anthropicProvider({ apiKey, baseUrl = 'https://api.anthropic.com' }) {
  return {
    name: 'anthropic',
    defaultModel: 'claude-sonnet-5-5',
    async chat({ model, system, messages, tools = [], maxTokens = 8192, onText, signal }) {
      const body = {
        model, max_tokens: maxTokens, stream: true, system,
        messages: messages.map(toAnthropic),
      };
      if (tools.length) body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }));
      const res = await fetchRetry(`${baseUrl}/v1/messages`, {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify(body),
      }, 'Anthropic');
      const blocks = [];
      let stop = 'end_turn', usage = {};
      for await (const { data } of sse(res)) {
        let ev; try { ev = JSON.parse(data); } catch { continue; }
        if (ev.type === 'message_start') usage = { ...ev.message.usage };
        else if (ev.type === 'content_block_start') blocks[ev.index] = ev.content_block.type === 'tool_use'
          ? { type: 'tool_use', id: ev.content_block.id, name: ev.content_block.name, input: {}, _json: '' }
          : { type: 'text', text: '' };
        else if (ev.type === 'content_block_delta') {
          const b = blocks[ev.index];
          if (ev.delta.type === 'text_delta') { b.text += ev.delta.text; onText?.(ev.delta.text); }
          else if (ev.delta.type === 'input_json_delta') b._json += ev.delta.partial_json;
        } else if (ev.type === 'message_delta') {
          if (ev.delta.stop_reason) stop = ev.delta.stop_reason;
          usage = { ...usage, ...ev.usage };
        } else if (ev.type === 'error') throw new Error(`Anthropic stream error: ${ev.error?.message}`);
      }
      const content = blocks.filter(Boolean).map((b) => {
        if (b.type === 'tool_use') { try { b.input = b._json ? JSON.parse(b._json) : {}; } catch { b.input = {}; } delete b._json; }
        return b;
      }).filter((b) => b.type !== 'text' || b.text);
      return { content, stop: stop === 'tool_use' ? 'tool_use' : stop === 'max_tokens' ? 'length' : 'end', usage };
    },
  };
}

function toAnthropic(m) {
  return { role: m.role, content: m.content.map((b) => {
    if (b.type === 'image') return { type: 'image', source: { type: 'base64', media_type: b.mime, data: b.data } };
    return b;
  }) };
}
