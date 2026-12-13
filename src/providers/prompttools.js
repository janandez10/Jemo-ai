/**
 * Tool calling for models WITHOUT native function-calling (many free models).
 * Tools are described in the system prompt; the model answers with <tool_call>{json}</tool_call>,
 * which is parsed back into normal tool_use blocks. Streaming hides the tag text from the user.
 */
const HOLD = '<tool_call'.length;

export function protocol(tools) {
  const lines = tools.map((t) => {
    const props = Object.entries(t.schema?.properties || {}).map(([k, v]) => `${k}${(t.schema.required || []).includes(k) ? '*' : ''}:${Array.isArray(v.type) ? v.type[0] : v.type || 'string'}`).join(', ');
    return `- ${t.name}(${props}) — ${String(t.description).split('\n')[0].slice(0, 200)}`;
  }).join('\n');
  return `# Tools
You can call tools. To call one, reply with EXACTLY this and nothing after it:
<tool_call>{"name": "TOOL_NAME", "arguments": {"param": "value"}}</tool_call>
You may write one short sentence before the call. You may emit several <tool_call> blocks in one reply to run tools in parallel.
The results come back in the next message inside <tool_result> tags. Then continue, or answer the user in plain text (no tool_call tag).
Never invent results. Parameters marked * are required.
Available tools:
${lines}`;
}

function toText(messages) {
  const names = new Map();
  return messages.map((m) => {
    const parts = [];
    for (const b of m.content) {
      if (b.type === 'text') parts.push(b.text);
      else if (b.type === 'tool_use') { names.set(b.id, b.name); parts.push(`<tool_call>${JSON.stringify({ name: b.name, arguments: b.input || {} })}</tool_call>`); }
      else if (b.type === 'tool_result') parts.push(`<tool_result name="${names.get(b.tool_use_id) || 'tool'}"${b.is_error ? ' error="true"' : ''}>\n${typeof b.content === 'string' ? b.content : JSON.stringify(b.content)}\n</tool_result>`);
      else if (b.type === 'image') parts.push(null);
    }
    const images = m.content.filter((b) => b.type === 'image');
    const text = parts.filter((p) => p != null).join('\n');
    return { role: m.role, content: [...images, { type: 'text', text: text || '(empty)' }] };
  });
}

export function parseCalls(text) {
  const calls = [];
  const re = /<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/g;
  let m;
  while ((m = re.exec(text))) {
    let raw = m[1].replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
    const end = raw.lastIndexOf('}');
    if (end >= 0) raw = raw.slice(0, end + 1);
    try {
      const j = JSON.parse(raw);
      if (j && typeof j.name === 'string') calls.push({ name: j.name, input: j.arguments ?? j.input ?? j.parameters ?? {} });
    } catch { /* ignore malformed call */ }
    if (m[0].length === 0) break;
  }
  return calls;
}

export function promptTools(inner) {
  return {
    name: inner.name, defaultModel: inner.defaultModel, mode: 'prompt',
    async chat({ system, messages, tools = [], onText, ...rest }) {
      if (!tools.length) return inner.chat({ system, messages, tools: [], onText, ...rest });
      let all = '', sent = 0;
      const res = await inner.chat({
        ...rest, tools: [], system: `${system}\n\n${protocol(tools)}`, messages: toText(messages),
        onText: (t) => {
          all += t;
          const i = all.indexOf('<tool_call');
          const safe = i >= 0 ? i : Math.max(sent, all.length - HOLD);
          if (safe > sent) { onText?.(all.slice(sent, safe)); sent = safe; }
        },
      });
      const full = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const calls = parseCalls(full);
      const visible = full.split('<tool_call')[0].trim();
      if (!calls.length) { if (full.length > sent && !/<tool_call/.test(full)) onText?.(full.slice(sent)); return { ...res, content: full ? [{ type: 'text', text: full }] : [], stop: res.stop === 'length' ? 'length' : 'end' }; }
      const content = [];
      if (visible) content.push({ type: 'text', text: visible });
      calls.forEach((c, i) => content.push({ type: 'tool_use', id: `pt_${Date.now().toString(36)}_${i}`, name: c.name, input: c.input }));
      return { content, stop: 'tool_use', usage: res.usage };
    },
  };
}

/** Try native function calling; if the model/API rejects `tools`, switch to the prompt protocol for good. */
export function autoTools(inner) {
  const fallback = promptTools(inner);
  let usePrompt = false;
  return {
    name: inner.name, defaultModel: inner.defaultModel,
    async chat(args) {
      if (usePrompt || !args.tools?.length) return usePrompt ? fallback.chat(args) : inner.chat(args);
      try { return await inner.chat(args); } catch (e) {
        if ((e.status === 400 || e.status === 422 || e.status === 404) && /tool|function|support/i.test(e.message)) { usePrompt = true; return fallback.chat(args); }
        throw e;
      }
    },
  };
}
