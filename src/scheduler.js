/** Runs scheduled tasks (every N minutes, or daily at HH:MM server time). High-risk tools are auto-denied. */
export function startScheduler(jemo, { tickMs = 30000, log = console.log } = {}) {
  const due = (t, now) => {
    if (!t.enabled) return false;
    if (t.every_min) return now - t.last_run >= t.every_min * 60000;
    if (t.at_time) {
      const [h, m] = t.at_time.split(':').map(Number);
      const slot = new Date(now); slot.setHours(h, m, 0, 0);
      return now >= slot.getTime() && t.last_run < slot.getTime();
    }
    return false;
  };
  const timer = setInterval(async () => {
    const now = Date.now();
    for (const t of jemo.store.tasks()) {
      if (!due(t, now)) continue;
      jemo.store.markTaskRun(t.id);
      try {
        const conv = jemo.store.newConversation(`⏰ ${t.name}`);
        const r = await jemo.chat({ conv, input: `[Scheduled task "${t.name}"]\n${t.prompt}`, approve: async () => false });
        log(`[scheduler] ${t.name}: ${r.text.slice(0, 120).replace(/\n/g, ' ')}`);
      } catch (e) { log(`[scheduler] ${t.name} failed: ${e.message}`); }
    }
  }, tickMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
