import { existsSync, readFileSync } from 'node:fs';
import { config } from '../config.js';
import { McpClient } from './mcp.js';
import { githubTools } from './github.js';
import { slackTools } from './slack.js';
import { restTools } from './rest.js';

/**
 * Connects everything declared in connectors.json (see connectors.example.json) plus
 * built-in GitHub/Slack when their tokens are set. Returns a status list for the UI.
 */
export class Connectors {
  constructor(registry) { this.registry = registry; this.clients = new Map(); this.status = []; }

  async loadAll() {
    const spec = existsSync(config.connectorsFile) ? JSON.parse(readFileSync(config.connectorsFile, 'utf8')) : {};
    this.status = [];
    if (config.githubToken || spec.github) this.addTools('github', githubTools(config.githubToken));
    if (config.slackToken) this.addTools('slack', slackTools(config.slackToken));
    for (const [name, s] of Object.entries(spec.rest || {})) this.addTools(`rest:${name}`, restTools(name, s));
    await Promise.all(Object.entries(spec.mcp || {}).map(([name, s]) => this.addMcp(name, s)));
    return this.status;
  }

  addTools(label, tools) {
    tools.forEach((t) => this.registry.add(t));
    this.status.push({ name: label, ok: true, tools: tools.map((t) => t.name) });
  }

  async addMcp(name, spec) {
    if (this.clients.has(name)) this.removeMcp(name);
    const c = new McpClient(name, spec);
    try {
      await c.start();
      const tools = await c.listTools();
      const safe = name.replace(/[^a-zA-Z0-9]/g, '_');
      const names = [];
      for (const t of tools) {
        const tn = `mcp_${safe}_${t.name}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
        names.push(tn);
        this.registry.add({
          name: tn, description: `[${name}] ${t.description || t.name}`.slice(0, 1000), schema: t.inputSchema || { type: 'object', properties: {} },
          risk: spec.trusted || t.annotations?.readOnlyHint ? 'low' : 'high',
          run: (input) => c.callTool(t.name, input),
        });
      }
      this.clients.set(name, c);
      this.status.push({ name: `mcp:${name}`, ok: true, tools: names });
    } catch (e) {
      c.stop();
      this.status.push({ name: `mcp:${name}`, ok: false, error: e.message });
    }
  }
  removeMcp(name) { this.clients.get(name)?.stop(); this.clients.delete(name); this.registry.remove(`mcp_${name.replace(/[^a-zA-Z0-9]/g, '_')}_`); }
  stopAll() { for (const c of this.clients.values()) c.stop(); }
}
