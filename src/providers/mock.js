/**
 * Deterministic offline provider for tests/demos. Understands:
 *   "/tool <name> <json>"  → requests that tool call
 * and otherwise echoes. After tool results it summarises them.
 */
export function mockProvider() {
  return {
    name: 'mock', defaultModel: 'mock-1',
    async chat({ messages, onText }) {
      const last = messages[messages.length - 1];
      const results = last.content.filter((b) => b.type === 'tool_result');
      let content;
      if (results.length) {
        content = [{ type: 'text', text: 'Tool says: ' + results.map((r) => (typeof r.content === 'string' ? r.content : JSON.stringify(r.content))).join(' | ').slice(0, 400) }];
      } else {
        const txt = last.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
        const m = /^\/tool (\S+)\s*(.*)$/s.exec(txt.trim());
        if (m) { let input = {}; try { input = m[2] ? JSON.parse(m[2]) : {}; } catch {} content = [{ type: 'tool_use', id: 'mock_' + Math.random().toString(36).slice(2), name: m[1], input }]; }
        else content = [{ type: 'text', text: 'Mock reply: ' + txt.slice(0, 300) }];
      }
      for (const b of content) if (b.type === 'text') onText?.(b.text);
      return { content, stop: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end', usage: { input_tokens: 0, output_tokens: 0 } };
    },
  };
}
