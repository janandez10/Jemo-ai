/**
 * Tool registry. A tool = { name, description, schema (JSON Schema), risk: 'low'|'high', run(input, ctx) }.
 * `high` risk tools ask for approval before running unless JEMO_AUTO_APPROVE is on.
 */
export class Registry {
  constructor() { this.tools = new Map(); }
  add(tool) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(tool.name)) throw new Error(`Bad tool name: ${tool.name}`);
    this.tools.set(tool.name, { risk: 'low', schema: { type: 'object', properties: {} }, ...tool });
    return this;
  }
  addAll(list) { list.forEach((t) => this.add(t)); return this; }
  remove(prefix) { for (const k of [...this.tools.keys()]) if (k.startsWith(prefix)) this.tools.delete(k); }
  get(name) { return this.tools.get(name); }
  list() { return [...this.tools.values()]; }
  /** Subset for sub-agents etc. */
  only(names) { const r = new Registry(); for (const n of names) if (this.tools.has(n)) r.tools.set(n, this.tools.get(n)); return r; }
  without(names) { const r = new Registry(); for (const [k, v] of this.tools) if (!names.includes(k)) r.tools.set(k, v); return r; }
}

export const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
export const obj = (properties, required = []) => ({ type: 'object', properties, required });
