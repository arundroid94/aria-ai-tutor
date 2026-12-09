// Safe maths-expression parser for graph plotting (no eval). Supports numbers, x, pi, e,
// + - * / ^, parentheses, implicit multiplication (2x, 3(x+1), 2sin(x)) and the functions
// sin cos tan sqrt abs log ln exp. compile("2x^2 - 3") → (x) => number. Pure — unit tested.

const FUNCS = { sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, abs: Math.abs, log: Math.log10, ln: Math.log, exp: Math.exp };

function tokenize(src) {
  const s = String(src).toLowerCase().replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/π/g, 'pi');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/[0-9.]/.test(c)) {
      let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++;
      out.push({ t: 'num', v: Number(s.slice(i, j)) }); i = j; continue;
    }
    if (/[a-z]/.test(c)) {
      let j = i; while (j < s.length && /[a-z]/.test(s[j])) j++;
      let word = s.slice(i, j);
      // split runs like "xsin" or "pix" into known names greedily
      while (word) {
        const name = ['sqrt', 'sin', 'cos', 'tan', 'abs', 'log', 'exp', 'ln', 'pi', 'x', 'e'].find((n) => word.startsWith(n));
        if (!name) throw new Error(`unknown name "${word}"`);
        out.push(FUNCS[name] ? { t: 'fn', v: name } : { t: name === 'x' ? 'x' : 'num', v: name === 'pi' ? Math.PI : name === 'e' ? Math.E : null });
        word = word.slice(name.length);
      }
      i = j; continue;
    }
    if ('+-*/^()'.includes(c)) { out.push({ t: c }); i++; continue; }
    throw new Error(`unexpected "${c}"`);
  }
  // implicit multiplication: 2x, 2(, )(, x(, )x, 2sin
  const res = [];
  for (const tok of out) {
    const prev = res.at(-1);
    const prevEnds = prev && (prev.t === 'num' || prev.t === 'x' || prev.t === ')');
    const curStarts = tok.t === 'num' || tok.t === 'x' || tok.t === '(' || tok.t === 'fn';
    if (prevEnds && curStarts) res.push({ t: '*' });
    res.push(tok);
  }
  return res;
}

/** Compile an expression in x to a function. Throws on syntax errors. */
export function compile(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const eat = (t) => { if (peek()?.t !== t) throw new Error(`expected "${t}"`); p++; };
  // expr := term (('+'|'-') term)* ; term := unary (('*'|'/') unary)* ; unary := '-' unary | power
  // power := atom ('^' unary)? ; atom := num | x | fn '(' expr ')' | '(' expr ')'
  const expr = () => { let f = term(); while (peek()?.t === '+' || peek()?.t === '-') { const op = toks[p++].t; const a = f; const b = term(); f = op === '+' ? (x) => a(x) + b(x) : (x) => a(x) - b(x); } return f; };
  const term = () => { let f = unary(); while (peek()?.t === '*' || peek()?.t === '/') { const op = toks[p++].t; const a = f; const b = unary(); f = op === '*' ? (x) => a(x) * b(x) : (x) => a(x) / b(x); } return f; };
  const unary = () => { if (peek()?.t === '-') { p++; const a = unary(); return (x) => -a(x); } if (peek()?.t === '+') { p++; return unary(); } return power(); };
  const power = () => { const a = atom(); if (peek()?.t === '^') { p++; const b = unary(); return (x) => a(x) ** b(x); } return a; };
  const atom = () => {
    const tok = toks[p++];
    if (!tok) throw new Error('unexpected end');
    if (tok.t === 'num') { const v = tok.v; return () => v; }
    if (tok.t === 'x') return (x) => x;
    if (tok.t === 'fn') { const fn = FUNCS[tok.v]; eat('('); const a = expr(); eat(')'); return (x) => fn(a(x)); }
    if (tok.t === '(') { const a = expr(); eat(')'); return a; }
    throw new Error(`unexpected "${tok.t}"`);
  };
  const f = expr();
  if (p !== toks.length) throw new Error('unexpected input after expression');
  return f;
}
