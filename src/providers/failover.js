/** Tries providers in order; a provider that fails is skipped for a minute. Never retries after text has streamed. */
export function failover(entries, { cooldownMs = 60000, log = () => {} } = {}) {
  const down = new Map();
  return {
    name: entries.map((e) => e.label).join(' → '),
    defaultModel: entries[0].model,
    entries,
    async chat(args) {
      let lastErr;
      const now = Date.now();
      const order = [...entries.filter((e) => (down.get(e) || 0) <= now), ...entries.filter((e) => (down.get(e) || 0) > now)];
      for (const e of order) {
        let streamed = false;
        try {
          return await e.provider.chat({ ...args, model: e.model, onText: (t) => { streamed = true; args.onText?.(t); } });
        } catch (err) {
          if (args.signal?.aborted || streamed) throw err;
          lastErr = err; down.set(e, Date.now() + cooldownMs);
          log(`[provider] ${e.label} failed: ${err.message.slice(0, 160)}`);
        }
      }
      throw new Error(`No AI model is available right now (${lastErr?.message?.slice(0, 200) || 'unknown error'}). Try again in a moment.`);
    },
  };
}
