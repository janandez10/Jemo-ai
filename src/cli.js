#!/usr/bin/env node
import readline from 'node:readline';
import { createJemo } from './runtime.js';
import { config } from './config.js';
import { startScheduler } from './scheduler.js';

const jemo = await createJemo();
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((r) => rl.question(q, r));
const c = (n, s) => `\x1b[${n}m${s}\x1b[0m`;
let conv;
startScheduler(jemo, { log: (m) => console.log(c(90, m)) });

console.log(c(36, `${config.name} — ${jemo.provider.name}/${jemo.model}`) + c(90, `  (by ${config.owner}) · /new /tools /memory /connectors /quit`));
for (const s of jemo.connectors.status) console.log(c(90, `  ${s.ok ? '✓' : '✗'} ${s.name} ${s.ok ? `(${s.tools.length} tools)` : s.error}`));

while (true) {
  const line = (await ask(c(32, '\nyou › '))).trim();
  if (!line) continue;
  if (line === '/quit' || line === '/exit') break;
  if (line === '/new') { conv = undefined; console.log('New chat.'); continue; }
  if (line === '/tools') { console.log(jemo.registry.list().map((t) => `${t.name} — ${t.description.slice(0, 70)}`).join('\n')); continue; }
  if (line === '/memory') { console.log(jemo.store.allMemories().map((m) => `[${m.id}] ${m.text}`).join('\n') || 'Empty'); continue; }
  if (line === '/connectors') { console.log(JSON.stringify(jemo.connectors.status, null, 1)); continue; }
  process.stdout.write(c(36, 'jemo › '));
  try {
    const r = await jemo.chat({
      conv, input: line,
      approve: async ({ name, input }) => /^y/i.test(await ask(c(33, `\n⚠ allow ${name} ${JSON.stringify(input).slice(0, 300)} ? [y/N] `))),
      emit: (e) => {
        if (e.type === 'text') process.stdout.write(e.text);
        else if (e.type === 'tool_call') process.stdout.write(c(90, `\n  ⚙ ${e.name} ${JSON.stringify(e.input).slice(0, 120)}\n`));
        else if (e.type === 'tool_result' && !e.ok) process.stdout.write(c(31, `  ✗ ${e.text.slice(0, 150)}\n`));
      },
    });
    conv = r.conv;
    console.log();
  } catch (e) { console.log(c(31, `\nError: ${e.message}`)); }
}
jemo.close();
process.exit(0);
