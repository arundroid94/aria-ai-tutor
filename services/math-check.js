// Deterministic checker for linear equations in one variable (Phase 3).
// The vision LLM transcribes; this module decides correctness, so Aria never
// "confidently validates uncertain calculations" on the model's word alone.
//
// Supports: integers/decimals, one variable letter, + − × ÷ * / ·, parentheses,
// implicit multiplication (2x, 3(x+1), (x+1)(2)), unicode minus. Non-linear → unsupported.

const EPS = 1e-9;

/** Normalise common handwriting/OCR symbol variants. */
export function normalizeExpr(s = '') {
  return String(s)
    .replace(/[−–—]/g, '-')
    .replace(/[×·∙]/g, '*')
    .replace(/÷/g, '/')
    .replace(/\s+/g, '')
    .replace(/\*\*/g, '^');
}

function tokenize(s) {
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const num = Number(s.slice(i, j));
      if (!Number.isFinite(num)) throw new Error('bad number');
      tokens.push({ t: 'num', v: num });
      i = j;
    } else if (/[a-zA-Z]/.test(c)) {
      tokens.push({ t: 'var', v: c.toLowerCase() });
      i++;
    } else if ('+-*/()^'.includes(c)) {
      tokens.push({ t: c });
      i++;
    } else {
      throw new Error(`unexpected "${c}"`);
    }
  }
  // Insert implicit multiplication: 2x, 2(, x(, )(, )2, )x
  const out = [];
  for (const tok of tokens) {
    const prev = out[out.length - 1];
    const prevEndsValue = prev && (prev.t === 'num' || prev.t === 'var' || prev.t === ')');
    const startsValue = tok.t === 'num' || tok.t === 'var' || tok.t === '(';
    if (prevEndsValue && startsValue) out.push({ t: '*' });
    out.push(tok);
  }
  return out;
}

// Linear value: { a: coefficient of variable, b: constant }
const lin = (a, b) => ({ a, b });

/** Parse a linear expression → {a, b, variable}. Throws on non-linear/invalid input. */
export function parseLinear(expr) {
  const tokens = tokenize(normalizeExpr(expr));
  let pos = 0;
  let variable = null;
  const peek = () => tokens[pos];
  const take = (t) => (tokens[pos]?.t === t ? tokens[pos++] : null);

  function primary() {
    const tok = tokens[pos++];
    if (!tok) throw new Error('unexpected end');
    if (tok.t === 'num') return lin(0, tok.v);
    if (tok.t === 'var') {
      if (variable && variable !== tok.v) throw new Error('more than one variable');
      variable = tok.v;
      return lin(1, 0);
    }
    if (tok.t === '(') {
      const v = sum();
      if (!take(')')) throw new Error('missing )');
      return v;
    }
    if (tok.t === '-') { const v = primary(); return lin(-v.a, -v.b); }
    if (tok.t === '+') return primary();
    throw new Error(`unexpected ${tok.t}`);
  }
  function power() {
    const base = primary();
    if (!take('^')) return base;
    const exp = primary();
    if (Math.abs(exp.a) > EPS) throw new Error('non-linear');
    if (Math.abs(base.a) < EPS) return lin(0, base.b ** exp.b);
    if (Math.abs(exp.b - 1) < EPS) return base;
    if (Math.abs(exp.b) < EPS) return lin(0, 1);
    throw new Error('non-linear');
  }
  function product() {
    let left = power();
    for (;;) {
      if (take('*')) {
        const r = power();
        if (Math.abs(left.a) > EPS && Math.abs(r.a) > EPS) throw new Error('non-linear');
        left = Math.abs(left.a) > EPS ? lin(left.a * r.b, left.b * r.b) : lin(r.a * left.b, r.b * left.b);
      } else if (take('/')) {
        const r = power();
        if (Math.abs(r.a) > EPS) throw new Error('variable in denominator');
        if (Math.abs(r.b) < EPS) throw new Error('division by zero');
        left = lin(left.a / r.b, left.b / r.b);
      } else return left;
    }
  }
  function sum() {
    let left = product();
    for (;;) {
      if (take('+')) { const r = product(); left = lin(left.a + r.a, left.b + r.b); }
      else if (take('-')) { const r = product(); left = lin(left.a - r.a, left.b - r.b); }
      else return left;
    }
  }

  const value = sum();
  if (pos !== tokens.length) throw new Error(`unexpected ${peek()?.t}`);
  return { ...value, variable };
}

/** Parse "lhs = rhs" → normalised a·v + b = 0 (a, b) with its variable. */
export function parseEquation(text) {
  const parts = normalizeExpr(text).split('=');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error('not a single equation');
  const L = parseLinear(parts[0]);
  const R = parseLinear(parts[1]);
  if (L.variable && R.variable && L.variable !== R.variable) throw new Error('more than one variable');
  return { a: L.a - R.a, b: L.b - R.b, variable: L.variable || R.variable };
}

/** Solution of a·v + b = 0: {kind: 'unique', value} | {kind: 'all'} | {kind: 'none'}. */
export function solve({ a, b }) {
  if (Math.abs(a) > EPS) return { kind: 'unique', value: -b / a };
  return Math.abs(b) < EPS ? { kind: 'all' } : { kind: 'none' };
}

function sameSolution(s1, s2) {
  if (s1.kind !== s2.kind) return false;
  return s1.kind !== 'unique' || Math.abs(s1.value - s2.value) < 1e-6;
}

const fmt = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1e4) / 1e4));

/**
 * Check a student's working against the problem.
 * @returns {{supported, solution?, steps: [{index, expression, verdict, note?}], firstErrorIndex}}
 * verdict: 'equivalent' | 'not_equivalent' | 'unparsed'
 */
export function checkSteps(problem, steps = []) {
  let reference;
  let refSource = 'problem';
  if (problem && String(problem).trim()) {
    // A stated problem we cannot handle (e.g. quadratic) → unsupported; never guess.
    try { reference = parseEquation(problem); } catch { return { supported: false, steps: [], firstErrorIndex: null }; }
  } else {
    // No problem statement: use the student's first parseable step as the reference.
    for (const s of steps) {
      try { reference = parseEquation(s); refSource = 'first_step'; break; } catch { /* keep looking */ }
    }
  }
  if (!reference) return { supported: false, steps: [], firstErrorIndex: null };

  const refSol = solve(reference);
  let firstErrorIndex = null;
  let prevSol = refSol;
  const results = steps.map((expression, index) => {
    try {
      const eq = parseEquation(expression);
      if (reference.variable && eq.variable && eq.variable !== reference.variable) throw new Error('variable mismatch');
      const sol = solve(eq);
      const ok = sameSolution(sol, refSol);
      if (!ok && firstErrorIndex === null) firstErrorIndex = index;
      // Did this step follow correctly from the previous one (error carried forward vs new error)?
      const followsPrevious = sameSolution(sol, prevSol);
      prevSol = sol;
      return { index, expression, verdict: ok ? 'equivalent' : 'not_equivalent', followsPrevious };
    } catch (err) {
      return { index, expression, verdict: 'unparsed', note: err.message };
    }
  });

  return {
    supported: true,
    referenceFrom: refSource,
    variable: reference.variable || 'x',
    solution: refSol.kind === 'unique' ? fmt(refSol.value) : refSol.kind,
    steps: results,
    firstErrorIndex,
  };
}
