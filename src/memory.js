import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';

/** SQLite store: conversations, messages, long-term memories, scheduled tasks, audit log. */
export function openStore(file = join(config.dataDir, 'jemo.db')) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY, title TEXT, created INTEGER, updated INTEGER);
    CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, conv TEXT, role TEXT, content TEXT, ts INTEGER);
    CREATE INDEX IF NOT EXISTS msg_conv ON messages(conv, id);
    CREATE TABLE IF NOT EXISTS memories(id TEXT PRIMARY KEY, text TEXT, tags TEXT, ts INTEGER);
    CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, name TEXT, prompt TEXT, every_min INTEGER, at_time TEXT, last_run INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1, created INTEGER);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, conv TEXT, tool TEXT, input TEXT, ok INTEGER);
  `);
  const now = () => Date.now();
  const q = (sql) => db.prepare(sql);

  return {
    db,
    newConversation(title = 'New chat') {
      const id = randomUUID();
      q('INSERT INTO conversations VALUES(?,?,?,?)').run(id, title, now(), now());
      return id;
    },
    hasConversation: (id) => !!q('SELECT 1 FROM conversations WHERE id=?').get(id),
    listConversations: (n = 50) => q('SELECT id,title,updated FROM conversations ORDER BY updated DESC LIMIT ?').all(n),
    renameConversation: (id, title) => q('UPDATE conversations SET title=? WHERE id=?').run(title.slice(0, 80), id),
    deleteConversation(id) { q('DELETE FROM messages WHERE conv=?').run(id); q('DELETE FROM conversations WHERE id=?').run(id); },
    addMessage(conv, msg) {
      q('INSERT INTO messages(conv,role,content,ts) VALUES(?,?,?,?)').run(conv, msg.role, JSON.stringify(msg.content), now());
      q('UPDATE conversations SET updated=? WHERE id=?').run(now(), conv);
    },
    messages(conv) { return q('SELECT role,content FROM messages WHERE conv=? ORDER BY id').all(conv).map((r) => ({ role: r.role, content: JSON.parse(r.content) })); },
    replaceMessages(conv, msgs) { q('DELETE FROM messages WHERE conv=?').run(conv); for (const m of msgs) this.addMessage(conv, m); },

    remember(text, tags = '') {
      const id = randomUUID().slice(0, 8);
      q('INSERT INTO memories VALUES(?,?,?,?)').run(id, text, tags, now());
      return id;
    },
    forget: (id) => q('DELETE FROM memories WHERE id=?').run(id).changes > 0,
    allMemories: () => q('SELECT * FROM memories ORDER BY ts DESC').all(),
    /** Keyword-overlap recall (no embeddings needed). */
    recall(query, n = 8) {
      const words = tokens(query);
      if (!words.length) return q('SELECT * FROM memories ORDER BY ts DESC LIMIT ?').all(n);
      return this.allMemories()
        .map((m) => { const t = new Set(tokens(m.text + ' ' + m.tags)); return { m, score: words.filter((w) => t.has(w)).length }; })
        .filter((x) => x.score > 0).sort((a, b) => b.score - a.score || b.m.ts - a.m.ts).slice(0, n).map((x) => x.m);
    },

    addTask(t) {
      const id = randomUUID().slice(0, 8);
      q('INSERT INTO tasks(id,name,prompt,every_min,at_time,created) VALUES(?,?,?,?,?,?)').run(id, t.name, t.prompt, t.everyMin || null, t.at || null, now());
      return id;
    },
    tasks: () => q('SELECT * FROM tasks ORDER BY created').all(),
    removeTask: (id) => q('DELETE FROM tasks WHERE id=?').run(id).changes > 0,
    markTaskRun: (id) => q('UPDATE tasks SET last_run=? WHERE id=?').run(now(), id),

    audit(conv, tool, input, ok) { q('INSERT INTO audit(ts,conv,tool,input,ok) VALUES(?,?,?,?,?)').run(now(), conv, tool, JSON.stringify(input).slice(0, 2000), ok ? 1 : 0); },
    auditLog: (n = 100) => q('SELECT * FROM audit ORDER BY id DESC LIMIT ?').all(n),
    close() { db.close(); },
  };
}

const STOP = new Set('the a an and or of to in on for is are was i you my me it this that with at by be'.split(' '));
function tokens(s) { return String(s).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)); }
