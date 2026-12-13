import { config } from '../config.js';
import { anthropicProvider } from './anthropic.js';
import { openaiProvider } from './openai.js';
import { mockProvider } from './mock.js';

export function makeProvider(name = config.provider) {
  switch (name) {
    case 'anthropic': return anthropicProvider({ apiKey: config.anthropicKey });
    case 'openai': return openaiProvider({ apiKey: config.openaiKey, baseUrl: config.openaiBase, name: 'openai' });
    case 'ollama': return openaiProvider({ baseUrl: config.ollamaBase, name: 'ollama', defaultModel: 'llama3.1' });
    case 'mock': return mockProvider();
    default: throw new Error(`Unknown provider "${name}" (use anthropic, openai, ollama or mock)`);
  }
}
