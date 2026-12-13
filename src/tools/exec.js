import { spawn } from 'node:child_process';
import { config } from '../config.js';
import { str, obj } from './registry.js';

function runProc(cmd, args, { cwd, timeoutMs = 30000, input } = {}) {
  return new Promise((res) => {
    const p = spawn(cmd, args, { cwd, env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8' } });
    let out = '', killed = false;
    const add = (d) => { if (out.length < 100_000) out += d; };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const t = setTimeout(() => { killed = true; p.kill('SIGKILL'); }, timeoutMs);
    p.on('close', (code) => { clearTimeout(t); res(`${out.trim()}\n[exit ${killed ? 'timeout' : code}]`.trim()); });
    p.on('error', (e) => { clearTimeout(t); res(`[error] ${e.message}`); });
    if (input) p.stdin.end(input); else p.stdin.end();
  });
}

export const execTools = [
  { name: 'run_js', description: 'Run JavaScript (Node) in an isolated sandbox with NO file, network or process access. Use console.log for output. Good for calculations, data wrangling and algorithms. 10 s limit.',
    schema: obj({ code: str('JavaScript source') }, ['code']),
    run: ({ code }) => runProc(process.execPath, ['--permission', '--no-warnings', '--input-type=module', '-e', code], { timeoutMs: 10000 }) },
  { name: 'run_shell', description: 'Run a shell command inside the workspace folder. Requires approval each time. Disabled unless JEMO_ALLOW_SHELL=true.',
    schema: obj({ command: str('Shell command'), timeout_s: { type: 'integer', description: 'Default 30, max 300' } }, ['command']),
    risk: 'high',
    run: ({ command, timeout_s = 30 }) => {
      if (!config.allowShell) throw new Error('Shell access is disabled. Set JEMO_ALLOW_SHELL=true to enable.');
      return runProc('bash', ['-lc', command], { cwd: config.workspace, timeoutMs: Math.min(300, timeout_s) * 1000 });
    } },
];
