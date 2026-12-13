import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// Minimal .env loader (no dependencies).
const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '');
  }
}

const env = (k, d = '') => process.env[k] ?? d;
const bool = (k) => /^(1|true|yes|on)$/i.test(env(k));

export const config = {
  provider: env('JEMO_PROVIDER', 'auto'),
  geminiKey: env('GEMINI_API_KEY'),
  groqKey: env('GROQ_API_KEY'),
  openrouterKey: env('OPENROUTER_API_KEY'),
  braveKey: env('BRAVE_API_KEY'),
  tavilyKey: env('TAVILY_API_KEY'),
  searxngUrl: env('SEARXNG_URL'),
  model: env('JEMO_MODEL', ''),
  anthropicKey: env('ANTHROPIC_API_KEY'),
  openaiKey: env('OPENAI_API_KEY'),
  openaiBase: env('OPENAI_BASE_URL', 'https://api.openai.com/v1'),
  ollamaBase: env('OLLAMA_BASE_URL', 'http://localhost:11434/v1'),
  port: Number(env('PORT', '8787')),
  host: env('HOST', '127.0.0.1'),
  token: env('JEMO_TOKEN'),
  workspace: resolve(env('JEMO_WORKSPACE', './workspace')),
  dataDir: resolve(env('JEMO_DATA', './data')),
  allowShell: bool('JEMO_ALLOW_SHELL'),
  autoApprove: bool('JEMO_AUTO_APPROVE'),
  githubToken: env('GITHUB_TOKEN'),
  slackToken: env('SLACK_BOT_TOKEN'),
  telegramToken: env('TELEGRAM_BOT_TOKEN'),
  telegramChats: env('TELEGRAM_ALLOWED_CHATS').split(',').map((s) => s.trim()).filter(Boolean),
  maxSteps: Number(env('JEMO_MAX_STEPS', '25')),
  contextChars: Number(env('JEMO_CONTEXT_CHARS', '240000')),
  connectorsFile: resolve(env('JEMO_CONNECTORS', './connectors.json')),
  skillsDir: resolve(env('JEMO_SKILLS', './skills')),
  name: 'Jemo AI',
  owner: 'Jan Tech',
};
mkdirSync(config.workspace, { recursive: true });
mkdirSync(config.dataDir, { recursive: true });
