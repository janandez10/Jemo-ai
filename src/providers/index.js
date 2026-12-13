import { config } from '../config.js';
import { anthropicProvider } from './anthropic.js';
import { openaiProvider } from './openai.js';
import { mockProvider } from './mock.js';
import { autoTools, promptTools } from './prompttools.js';
import { failover } from './failover.js';

const env = (k, d) => process.env[k] || d;

/**
 * Free-tier presets. `auto` builds a chain from every key you configured, best first,
 * and always ends with Pollinations (no key needed) so Jemo answers out of the box.
 */
const PRESETS = {
  gemini: () => config.geminiKey && { base: 'https://generativelanguage.googleapis.com/v1beta/openai', key: config.geminiKey, model: env('GEMINI_MODEL', 'gemini-2.5-flash'), mode: 'native' },
  groq: () => config.groqKey && { base: 'https://api.groq.com/openai/v1', key: config.groqKey, model: env('GROQ_MODEL', 'llama-3.3-70b-versatile'), mode: 'native' },
  openrouter: () => config.openrouterKey && { base: 'https://openrouter.ai/api/v1', key: config.openrouterKey, model: env('OPENROUTER_MODEL', 'meta-llama/llama-3.3-70b-instruct:free'), mode: 'auto' },
  pollinations: () => ({ base: 'https://text.pollinations.ai/openai', key: '', model: env('POLLINATIONS_MODEL', 'openai'), mode: 'prompt' }),
};

function entry(name) {
  const p = PRESETS[name]?.();
  if (!p) return null;
  const inner = openaiProvider({ apiKey: p.key, baseUrl: p.base, name, defaultModel: p.model });
  const provider = p.mode === 'prompt' ? promptTools(inner) : p.mode === 'auto' ? autoTools(inner) : inner;
  return { label: name, provider, model: p.model };
}

export function makeProvider(name = config.provider) {
  switch (name) {
    case 'anthropic': return anthropicProvider({ apiKey: config.anthropicKey });
    case 'openai': return openaiProvider({ apiKey: config.openaiKey, baseUrl: config.openaiBase, name: 'openai' });
    case 'ollama': return openaiProvider({ baseUrl: config.ollamaBase, name: 'ollama', defaultModel: 'llama3.1' });
    case 'mock': return mockProvider();
    case 'auto': {
      const order = (process.env.JEMO_PROVIDERS || 'gemini,groq,openrouter,pollinations').split(',').map((s) => s.trim());
      const entries = order.map(entry).filter(Boolean);
      if (!entries.length) throw new Error('No provider configured');
      return failover(entries, { log: (m) => console.error(m) });
    }
    default: {
      const e = entry(name);
      if (!e) throw new Error(`Unknown provider "${name}" (auto, gemini, groq, openrouter, pollinations, anthropic, openai, ollama, mock) or missing API key`);
      return failover([e]);
    }
  }
}
