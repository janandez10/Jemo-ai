import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, realpathSync, existsSync } from 'node:fs';
import { resolve, relative, dirname, sep, join } from 'node:path';
import { config } from '../config.js';
import { str, obj } from './registry.js';

/** Resolve a path inside the workspace; refuses `..` and symlink escapes. */
export function inWorkspace(p, root = config.workspace) {
  const full = resolve(root, p || '.');
  const rootReal = realpathSync(root);
  let probe = full;
  while (!existsSync(probe) && probe !== dirname(probe)) probe = dirname(probe);
  const real = realpathSync(probe);
  if (real !== rootReal && !real.startsWith(rootReal + sep)) throw new Error('Path is outside the workspace');
  return full;
}

const MAX = 200_000;

export const fileTools = [
  { name: 'read_file', description: 'Read a UTF-8 text file from the workspace. Optional line range.',
    schema: obj({ path: str('Path relative to the workspace'), start: { type: 'integer' }, end: { type: 'integer' } }, ['path']),
    run({ path, start, end }) {
      const lines = readFileSync(inWorkspace(path), 'utf8').split('\n');
      const s = Math.max(1, start || 1), e = Math.min(lines.length, end || lines.length);
      const out = lines.slice(s - 1, e).map((l, i) => `${s + i}\t${l}`).join('\n');
      return out.length > MAX ? out.slice(0, MAX) + '\n…[truncated]' : out;
    } },
  { name: 'write_file', description: 'Create or overwrite a file in the workspace (parent folders are created).',
    schema: obj({ path: str('Path relative to the workspace'), content: str('Full file content') }, ['path', 'content']),
    run({ path, content }) { const f = inWorkspace(path); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, content); return `Wrote ${content.length} chars to ${path}`; } },
  { name: 'edit_file', description: 'Replace one exact, unique occurrence of old_text with new_text in a file.',
    schema: obj({ path: str('File path'), old_text: str('Exact text to replace (must occur once)'), new_text: str('Replacement') }, ['path', 'old_text', 'new_text']),
    run({ path, old_text, new_text }) {
      const f = inWorkspace(path); const src = readFileSync(f, 'utf8');
      const n = src.split(old_text).length - 1;
      if (n !== 1) throw new Error(n === 0 ? 'old_text not found' : `old_text occurs ${n} times; make it unique`);
      writeFileSync(f, src.replace(old_text, () => new_text)); return `Edited ${path}`;
    } },
  { name: 'list_dir', description: 'List files and folders in a workspace directory.',
    schema: obj({ path: str('Directory (default: workspace root)') }),
    run({ path = '.' }) {
      return readdirSync(inWorkspace(path), { withFileTypes: true }).map((d) => d.isDirectory() ? d.name + '/' : `${d.name}  (${statSync(join(inWorkspace(path), d.name)).size} B)`).join('\n') || '(empty)';
    } },
  { name: 'search_files', description: 'Search workspace text files for a regex (like grep -rn). Returns file:line: text.',
    schema: obj({ pattern: str('JavaScript regular expression'), path: str('Folder to search (default: workspace)') }, ['pattern']),
    run({ pattern, path = '.' }) {
      const re = new RegExp(pattern, 'i'); const hits = [];
      const walk = (dir) => {
        for (const d of readdirSync(dir, { withFileTypes: true })) {
          if (hits.length >= 100) return;
          if (d.name === 'node_modules' || d.name === '.git') continue;
          const f = join(dir, d.name);
          if (d.isDirectory()) walk(f);
          else if (statSync(f).size < 1_000_000) {
            let t; try { t = readFileSync(f, 'utf8'); } catch { continue; }
            if (t.includes('\0')) continue;
            t.split('\n').forEach((l, i) => { if (re.test(l) && hits.length < 100) hits.push(`${relative(config.workspace, f)}:${i + 1}: ${l.slice(0, 200)}`); });
          }
        }
      };
      walk(inWorkspace(path));
      return hits.join('\n') || 'No matches';
    } },
];
