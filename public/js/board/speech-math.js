// Spoken-maths capture: equations Aria writes in her spoken text ("y = 10 - 6 = 4") but forgets
// to put on the board are detected and written as maths lines, so every step she says is on the
// board. Pure — unit tested (tests/speech-math.test.js).

const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };
const MATHY = /^[A-Za-z0-9()+\-−–×÷*/^.,:?!²³⁴⁵⁶⁷⁸⁹⁰¹√πθαβ°]+$/;
const isMathToken = (t) => MATHY.test(t) && !/[A-Za-z]{2,}/.test(t) && !/^(I|A)$/.test(t);
const OPERATOR = /^[+\-−–×÷*/^=]$/;

/** Plain-text maths in a sentence (already cleaned of tags/TeX delimiters), e.g. "y = 10 - 6 = 4". */
export function extractMath(sentence) {
  const tokens = String(sentence || '').replace(/=/g, ' = ').replace(/([×÷])/g, ' $1 ').split(/\s+/).filter(Boolean);
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    if (tokens[i] !== '=') { i++; continue; }
    let a = i;
    // A lone "I"/"A" is a pronoun/article, except right before "=" ("I = π²/4").
    while (a > 0 && (isMathToken(tokens[a - 1]) || (a === i && /^(I|A)$/.test(tokens[a - 1]))) && !/[.,:?!]$/.test(tokens[a - 1])) a--;
    let b = i;
    while (b + 1 < tokens.length && (tokens[b + 1] === '=' || isMathToken(tokens[b + 1]))) {
      b++;
      if (/[.,:?!]$/.test(tokens[b]) && !/^\d+\.\d+$/.test(tokens[b])) break; // clause ends here
    }
    i = b + 1;
    const expr = tokens.slice(a, b + 1).join(' ').replace(/[.,:?!]+$/, '').trim();
    const [lhs, ...rest] = expr.split('=');
    if (!/\d/.test(expr) || !lhs.trim() || !rest.join('=').trim()) continue;
    if (OPERATOR.test(expr.trim().slice(-1))) continue;
    if (expr.replace(/\s/g, '').length < 3) continue;
    let depth = 0;
    for (const ch of expr) { if (ch === '(') depth++; else if (ch === ')') depth--; if (depth < 0) break; }
    if (depth !== 0) continue;                             // unbalanced → a fragment, not a formula
    if (/^[)+\-−–×÷*/^=]/.test(expr)) continue;
    out.push(expr);
  }
  return out.slice(0, 3);
}

/** Plain maths → TeX for the renderer. */
export function toTex(expr) {
  return String(expr)
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (s) => `^{${[...s].map((c) => SUP[c]).join('')}}`)
    .replace(/×|\*/g, ' \\times ')
    .replace(/÷/g, ' \\div ')
    .replace(/[−–]/g, '-')
    .replace(/√\s*(\d+|[a-z])/g, '\\sqrt{$1}')
    .replace(/π/g, '\\pi ').replace(/θ/g, '\\theta ').replace(/α/g, '\\alpha ').replace(/β/g, '\\beta ').replace(/°/g, '^{\\circ}')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Canonical form to compare spoken maths with TeX already on the board. */
export function normMath(s) {
  return String(s || '')
    .replace(/\\cssId\{[^}]*\}/g, '')
    .replace(/\\(?:left|right|,|;|!|quad)/g, '')
    .replace(/\\times|\\cdot|×|\*/g, '*')
    .replace(/\\div|÷/g, '/')
    .replace(/\\pi|π/g, 'pi').replace(/\\theta|θ/g, 'theta')
    .replace(/[−–]/g, '-')
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '$1/$2')
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (x) => `^${[...x].map((c) => SUP[c]).join('')}`)
    .replace(/\\text\{[^}]*\}/g, '')
    .replace(/[{}\s]/g, '')
    .replace(/\\/g, '')
    .toLowerCase();
}
