import { str, obj } from './registry.js';

/** Memory, scheduling, skills and sub-agent tools — they use the runtime context (ctx). */
export const agenticTools = [
  { name: 'remember', description: 'Save a durable fact about the user or their projects to long-term memory (preferences, names, decisions).',
    schema: obj({ text: str('The fact, written as a self-contained sentence'), tags: str('Optional comma-separated tags') }, ['text']),
    run: ({ text, tags }, ctx) => `Saved (id ${ctx.store.remember(text, tags)})` },
  { name: 'recall', description: 'Search long-term memory by keywords. Call this before answering questions about the user\'s past preferences or projects.',
    schema: obj({ query: str('Keywords') }, ['query']),
    run: ({ query }, ctx) => ctx.store.recall(query).map((m) => `[${m.id}] ${m.text}`).join('\n') || 'Nothing remembered about that.' },
  { name: 'forget', description: 'Delete a memory by id.', schema: obj({ id: str('Memory id') }, ['id']),
    run: ({ id }, ctx) => (ctx.store.forget(id) ? 'Forgotten' : 'No such memory') },

  { name: 'schedule_task', description: 'Schedule a prompt for Jemo to run automatically — either every N minutes (every_min) or daily at HH:MM server time (at). Results are saved as a chat.',
    schema: obj({ name: str('Short name'), prompt: str('What Jemo should do each time'), every_min: { type: 'integer' }, at: str('HH:MM, 24h') }, ['name', 'prompt']),
    risk: 'high',
    run({ name, prompt, every_min, at }, ctx) {
      if (!every_min && !/^\d\d:\d\d$/.test(at || '')) throw new Error('Give every_min or at (HH:MM)');
      if (every_min && every_min < 1) throw new Error('every_min must be >= 1');
      return `Scheduled "${name}" (id ${ctx.store.addTask({ name, prompt, everyMin: every_min, at })})`;
    } },
  { name: 'list_tasks', description: 'List scheduled tasks.', schema: obj({}),
    run: (_, ctx) => ctx.store.tasks().map((t) => `[${t.id}] ${t.name} — ${t.every_min ? `every ${t.every_min} min` : `daily ${t.at_time}`}: ${t.prompt.slice(0, 80)}`).join('\n') || 'No scheduled tasks.' },
  { name: 'cancel_task', description: 'Cancel a scheduled task by id.', schema: obj({ id: str('Task id') }, ['id']),
    run: ({ id }, ctx) => (ctx.store.removeTask(id) ? 'Cancelled' : 'No such task') },

  { name: 'use_skill', description: 'Load the detailed instructions of one of the available skills (listed in the system prompt) and follow them.',
    schema: obj({ name: str('Skill name') }, ['name']),
    run({ name }, ctx) { const s = ctx.skills.get(name); if (!s) throw new Error(`No skill "${name}". Available: ${[...ctx.skills.keys()].join(', ') || 'none'}`); return s.body; } },

  { name: 'delegate', description: 'Hand a self-contained sub-task to a fresh sub-agent with its own context (good for research or long chores). Several delegate calls in one turn run in parallel. Returns only its final answer.',
    schema: obj({ task: str('Complete instructions with all needed context'), tools: { type: 'array', items: { type: 'string' }, description: 'Optional allow-list of tool names' } }, ['task']),
    run: ({ task, tools }, ctx) => ctx.spawn(task, tools) },
];
