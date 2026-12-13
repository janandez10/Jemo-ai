import { str, obj } from '../tools/registry.js';

export function slackTools(token) {
  const api = async (method, params) => {
    const res = await fetch(`https://slack.com/api/${method}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(params), signal: AbortSignal.timeout(20000) });
    const j = await res.json(); if (!j.ok) throw new Error(`Slack: ${j.error}`); return j;
  };
  return [
    { name: 'slack_post_message', description: 'Post a message to a Slack channel (id or name).', risk: 'high', schema: obj({ channel: str('Channel id or #name'), text: str('Message') }, ['channel', 'text']),
      run: async ({ channel, text }) => `Posted (ts ${(await api('chat.postMessage', { channel, text })).ts})` },
    { name: 'slack_read_channel', description: 'Read recent messages of a channel (by id).', schema: obj({ channel: str('Channel id'), limit: { type: 'integer' } }, ['channel']),
      run: async ({ channel, limit = 20 }) => (await api('conversations.history', { channel, limit })).messages.map((m) => `${m.user || m.bot_id}: ${m.text}`).join('\n') },
    { name: 'slack_list_channels', description: 'List public Slack channels.', schema: obj({}),
      run: async () => (await api('conversations.list', { limit: 200, types: 'public_channel' })).channels.map((c) => `${c.id} #${c.name}`).join('\n') },
  ];
}
