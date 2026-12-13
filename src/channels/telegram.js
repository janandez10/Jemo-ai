import { config } from '../config.js';

/** Telegram bot channel (long polling). Only chats listed in TELEGRAM_ALLOWED_CHATS may talk to Jemo. */
export function startTelegram(jemo, { log = console.log } = {}) {
  const token = config.telegramToken;
  if (!token) return null;
  if (!config.telegramChats.length) { log('[telegram] TELEGRAM_ALLOWED_CHATS is empty — bot disabled for safety'); return null; }
  const api = (m, body) => fetch(`https://api.telegram.org/bot${token}/${m}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) }).then((r) => r.json());
  const convs = new Map(); const approvals = new Map();
  let offset = 0, stopped = false;

  const send = async (chat, text) => { for (let i = 0; i < text.length || i === 0; i += 4000) await api('sendMessage', { chat_id: chat, text: text.slice(i, i + 4000) || '…' }); };

  async function handle(chat, text) {
    const pend = approvals.get(chat);
    if (pend && /^\/?(yes|y|no|n)$/i.test(text.trim())) { approvals.delete(chat); pend(/^\/?(yes|y)$/i.test(text.trim())); return; }
    if (text === '/new') { convs.delete(chat); return send(chat, 'New chat started.'); }
    if (jemo.isBusy(convs.get(chat))) return send(chat, 'Still working on the previous message…');
    api('sendChatAction', { chat_id: chat, action: 'typing' });
    try {
      const r = await jemo.chat({
        conv: convs.get(chat), input: text,
        approve: ({ name, input }) => new Promise((res) => {
          approvals.set(chat, res); setTimeout(() => { if (approvals.get(chat) === res) { approvals.delete(chat); res(false); } }, 120000);
          send(chat, `⚠️ Jemo wants to run ${name}\n${JSON.stringify(input).slice(0, 500)}\n\nReply yes or no.`);
        }),
      });
      convs.set(chat, r.conv);
      await send(chat, r.text || '(no reply)');
    } catch (e) { await send(chat, `Error: ${e.message}`); }
  }

  (async () => {
    log('[telegram] bot started');
    while (!stopped) {
      try {
        const r = await api('getUpdates', { offset, timeout: 25 });
        for (const u of r.result || []) {
          offset = u.update_id + 1;
          const m = u.message; if (!m?.text) continue;
          if (!config.telegramChats.includes(String(m.chat.id))) { await send(m.chat.id, 'Not authorised.'); continue; }
          handle(m.chat.id, m.text);
        }
      } catch { await new Promise((r) => setTimeout(r, 5000)); }
    }
  })();
  return () => { stopped = true; };
}
