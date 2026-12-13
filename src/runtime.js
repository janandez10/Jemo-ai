import { config } from './config.js';
import { openStore } from './memory.js';
import { makeProvider } from './providers/index.js';
import { builtinRegistry } from './tools/index.js';
import { loadSkills } from './skills.js';
import { Connectors } from './connectors/manager.js';
import { runAgent, systemPrompt } from './agent.js';

/** Wires everything together. One Jemo instance serves the web UI, CLI, Telegram and the scheduler. */
export async function createJemo(opts = {}) {
  const store = opts.store || openStore();
  const provider = opts.provider || makeProvider();
  const model = opts.model || config.model || provider.defaultModel;
  const registry = opts.registry || builtinRegistry();
  const skills = loadSkills();
  const connectors = new Connectors(registry);
  if (opts.connect !== false) await connectors.loadAll();
  const busy = new Set();
  const aborts = new Map();

  const baseSystem = (extra) => systemPrompt({ skills, memories: store.allMemories().slice(0, 25), extra });

  /** A sub-agent: fresh context, same tools minus delegation/scheduling, depth 1 only. */
  async function spawn(task, toolNames, parent = {}) {
    const reg = toolNames?.length ? registry.only(toolNames).without(['delegate']) : registry.without(['delegate', 'schedule_task', 'cancel_task']);
    const hist = [];
    const r = await runAgent({
      provider, model, system: baseSystem('\nYou are a sub-agent. Complete the task and reply with a concise, complete final answer.'),
      history: hist, input: task, registry: reg, ctx: { store, conv: parent.conv, skills, spawn: () => { throw new Error('Sub-agents cannot delegate'); } },
      approve: parent.approve, maxSteps: 15, signal: parent.signal, depth: 1,
    });
    return r.text || '(no answer)';
  }

  async function chat({ conv, input, emit = () => {}, approve, signal }) {
    if (!conv || !store.hasConversation(conv)) conv = store.newConversation();
    if (busy.has(conv)) throw new Error('This chat is already working on something');
    busy.add(conv);
    const ac = new AbortController();
    aborts.set(conv, ac);
    signal?.addEventListener('abort', () => ac.abort());
    try {
      const history = store.messages(conv);
      const first = history.length === 0;
      let compacted = false;
      const text = typeof input === 'string' ? input : input.filter((b) => b.type === 'text').map((b) => b.text).join(' ');
      if (first) store.renameConversation(conv, text.slice(0, 60) || 'New chat');
      emit({ type: 'conversation', id: conv });
      const ctx = { store, conv, skills, spawn: (task, tools) => spawn(task, tools, { conv, approve, signal: ac.signal }) };
      const startLen = history.length;
      const saved = [];
      const res = await runAgent({
        provider, model, system: baseSystem(opts.extraSystem), history, input, registry, ctx, approve, signal: ac.signal,
        emit: (e) => { if (e.type === 'compacted') compacted = true; emit(e); },
        onMessage: (m) => saved.push(m),
      });
      if (compacted) store.replaceMessages(conv, history); else saved.forEach((m) => store.addMessage(conv, m));
      void startLen;
      return { conv, ...res };
    } finally { busy.delete(conv); aborts.delete(conv); }
  }

  return {
    store, provider, model, registry, skills, connectors, chat, spawn,
    stop: (conv) => aborts.get(conv)?.abort(),
    isBusy: (conv) => busy.has(conv),
    close() { connectors.stopAll(); store.close(); },
  };
}
