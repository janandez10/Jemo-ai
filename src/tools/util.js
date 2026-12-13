import { str, obj } from './registry.js';

/** Safe arithmetic evaluator (no eval). Supports + - * / ^ % parentheses, functions and constants. */
export function calc(expr) {
  const toks = String(expr).toLowerCase().match(/\d+\.?\d*(?:e[+-]?\d+)?|[a-z_]+|[-+*/^%(),]/g) || [];
  let i = 0;
  const fns = { sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan, ln: Math.log, log: Math.log10, exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max, pow: Math.pow };
  const consts = { pi: Math.PI, e: Math.E };
  const peek = () => toks[i], next = () => toks[i++];
  function primary() {
    const t = next();
    if (t === undefined) throw new Error('Unexpected end');
    if (/^\d/.test(t)) return parseFloat(t);
    if (t === '(') { const v = add(); if (next() !== ')') throw new Error('Missing )'); return v; }
    if (t === '-') return -unary();
    if (t === '+') return unary();
    if (t in consts) return consts[t];
    if (t in fns) {
      if (next() !== '(') throw new Error(`${t} needs (`);
      const args = [];
      if (peek() !== ')') { do args.push(add()); while (peek() === ',' && next()); }
      if (next() !== ')') throw new Error('Missing )');
      return fns[t](...args);
    }
    throw new Error(`Unexpected "${t}"`);
  }
  function unary() { return primary(); }
  function pow() { const b = primary(); if (peek() === '^') { next(); return b ** pow(); } return b; }
  function mul() { let v = pow(); while (['*', '/', '%'].includes(peek())) { const o = next(); const r = pow(); v = o === '*' ? v * r : o === '/' ? v / r : v % r; } return v; }
  function add() { let v = mul(); while (['+', '-'].includes(peek())) { const o = next(); const r = mul(); v = o === '+' ? v + r : v - r; } return v; }
  const v = add();
  if (i < toks.length) throw new Error(`Unexpected "${toks[i]}"`);
  return v;
}

export const utilTools = [
  { name: 'calculator', description: 'Evaluate a math expression exactly (e.g. "(1200*0.18)+sqrt(144)").', schema: obj({ expression: str('Math expression') }, ['expression']),
    run: ({ expression }) => String(calc(expression)) },
  { name: 'datetime', description: 'Current date and time (UTC and a requested time zone, default Africa/Kampala).', schema: obj({ timezone: str('IANA zone, e.g. Africa/Kampala') }),
    run({ timezone = 'Africa/Kampala' }) {
      const d = new Date();
      return `UTC: ${d.toISOString()}\n${timezone}: ${d.toLocaleString('en-GB', { timeZone: timezone, dateStyle: 'full', timeStyle: 'long' })}`;
    } },
];
