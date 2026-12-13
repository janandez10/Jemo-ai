import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';

/** Skills = folders with SKILL.md ("---\nname:\ndescription:\n---\nbody"). Loaded on demand via use_skill. */
export function loadSkills(dir = config.skillsDir) {
  const out = new Map();
  if (!existsSync(dir)) return out;
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const f = join(dir, d.name, 'SKILL.md');
    if (!d.isDirectory() || !existsSync(f)) continue;
    const src = readFileSync(f, 'utf8');
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(src);
    const meta = {};
    if (m) for (const l of m[1].split(/\r?\n/)) { const kv = /^(\w+):\s*(.*)$/.exec(l); if (kv) meta[kv[1]] = kv[2]; }
    out.set(meta.name || d.name, { name: meta.name || d.name, description: meta.description || '', body: (m ? m[2] : src).trim() });
  }
  return out;
}
