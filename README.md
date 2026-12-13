# Jemo AI

**Jemo AI** is a private, self-hosted AI agent platform owned by **Jan Tech**. It is a model-agnostic agent: it plugs into Claude, OpenAI-compatible APIs or free local models (Ollama), and gives them tools, memory, skills, sub-agents, a scheduler and connectors to your apps — through a web app, a terminal, a Telegram bot or an HTTP API.

Zero npm dependencies. Node ≥ 22.5. Your data stays in a local SQLite file.

## Quick start

```bash
cp .env.example .env        # set JEMO_PROVIDER, model and a long JEMO_TOKEN
npm start                   # web app + API  → http://127.0.0.1:8787
npm run cli                 # terminal chat
npm test
```

**Free / private models:** install [Ollama](https://ollama.com), `ollama pull llama3.1`, keep `JEMO_PROVIDER=ollama`.
**Claude:** `JEMO_PROVIDER=anthropic`, `ANTHROPIC_API_KEY=…`. **OpenAI / OpenRouter / Groq / LM Studio / vLLM:** `JEMO_PROVIDER=openai` with `OPENAI_BASE_URL` and key.

## What it can do

| Area | Features |
|---|---|
| **Agent loop** | Multi-step tool use, parallel tool calls, streaming, stop button, step limit, automatic context compaction (endless chats) |
| **Models** | Anthropic, OpenAI-compatible (OpenAI, OpenRouter, Groq, Together, LM Studio, vLLM), Ollama, mock for tests; retries with backoff; image input |
| **Built-in tools** | web search, web fetch (SSRF-protected), HTTP requests, workspace files (read/write/edit/list/grep), sandboxed JavaScript, calculator, date/time, optional shell |
| **Connectors** | **MCP** (any stdio or HTTP MCP server → Gmail, Drive, Notion, Postgres, Playwright browser, …), **GitHub**, **Slack**, **generic REST** (declare any API in JSON, no code), **Telegram** chat channel |
| **Memory** | Long-term facts (`remember` / `recall` / `forget`), saved chats, editable in the UI |
| **Skills** | Drop a folder with `SKILL.md` into `skills/`; Jemo loads it on demand (`research` and `code-review` included) |
| **Sub-agents** | `delegate` spawns parallel sub-agents with their own context |
| **Scheduler** | "Every 30 min / daily at 08:00, do X" — runs unattended (risky tools auto-denied) |
| **Safety** | Token auth, approval prompts for risky tools, workspace sandbox (no `..`/symlink escapes), SSRF guard, `--permission` sandbox for JS, shell off by default, audit log, prompt-injection guard in the system prompt, request size/rate limits |

## Connectors

Create `connectors.json` (see `connectors.example.json`):

```json
{
  "mcp":  { "playwright": { "command": "npx", "args": ["-y", "@playwright/mcp@latest"] },
            "remote":     { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer …" } } },
  "rest": { "weather": { "baseUrl": "https://api.open-meteo.com/v1",
            "endpoints": [{ "name": "forecast", "path": "/forecast",
              "params": { "latitude": {"type":"number","in":"query","required":true},
                          "longitude": {"type":"number","in":"query","required":true} } }] } }
}
```

* MCP tools appear as `mcp_<server>_<tool>`. Tools not marked read-only ask for approval unless the server has `"trusted": true`.
* Set `GITHUB_TOKEN` / `SLACK_BOT_TOKEN` for the built-in connectors; `TELEGRAM_BOT_TOKEN` + `TELEGRAM_ALLOWED_CHATS` for the Telegram bot.
* REST values like `${MY_KEY}` are read from the environment, so secrets never live in the file.

## API

All `/api/*` calls need `Authorization: Bearer <JEMO_TOKEN>`.

| Method | Path | |
|---|---|---|
| POST | `/api/chat` `{message, conv?, images?}` | Server-sent events: `text`, `tool_call`, `tool_result`, `approval`, `done`… |
| POST | `/api/approve` `{id, allow}` | answer an `approval` event |
| POST | `/api/stop` `{conv}` | |
| GET/DELETE | `/api/conversations[/:id]` | |
| GET/POST/DELETE | `/api/memories[/:id]` | |
| GET/DELETE | `/api/tasks[/:id]` | scheduled tasks |
| GET | `/api/tools`, `/api/connectors`, `/api/audit` | |

## Adding your own tool

```js
registry.add({
  name: 'my_tool', description: 'What it does', risk: 'low',      // 'high' = asks approval
  schema: { type: 'object', properties: { x: { type: 'string' } }, required: ['x'] },
  async run({ x }, ctx) { return `got ${x}`; },
});
```

## Deploying safely

* Keep `HOST=127.0.0.1` and put it behind HTTPS (Caddy, Cloudflare Tunnel, Tailscale) before exposing it.
* Use a long random `JEMO_TOKEN`. Leave `JEMO_ALLOW_SHELL` off unless you need it.
* Back up `data/jemo.db`.

## Layout

```
src/agent.js        agent loop, prompts, compaction
src/providers/      anthropic, openai-compatible (+ollama), mock
src/tools/          registry + built-in tools
src/connectors/     mcp, github, slack, rest, manager
src/channels/       telegram
src/memory.js       SQLite store      src/skills.js  skills loader
src/scheduler.js    scheduled tasks   src/runtime.js wiring
src/server.js       HTTP API + web    src/cli.js     terminal
web/index.html      single-file web app
```

© Jan Tech. Private project.
