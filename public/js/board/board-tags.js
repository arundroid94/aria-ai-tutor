// Board tags: how Aria drives the board from inside her own reply, in the same LLM decision as
// her speech. She writes  [board {"op":"math","id":"m1","tex":"2x = 10"}]  right after the
// sentence it belongs to. TTS skips square-bracket content (Agora join API tts.skip_patterns: 4),
// so the tag is never spoken; the agent transcript still carries it, sentence by sentence, so the
// board updates as she speaks. Pure — unit tested (tests/board-tags.test.js).
//
// Compact forms (no JSON arrays inside tags, so the bracket pattern stays unambiguous):
//   table:   "rows": "Goes in|Comes out; Water|Oxygen"            (cells | , rows ;)
//   diagram: "flow": "Sunlight > Photosynthesis; Water > Photosynthesis; Photosynthesis > Glucose: makes"
//            "dir":  "LR" | "TD"                                   (edge label after ':')
//   node:    the node's label text, e.g. "node":"Photosynthesis"

const OPEN_RE = /\[board\s*/gi;

/** Index just past a balanced JSON object starting at `i` (which must be '{'), or -1. */
function matchObject(s, i) {
  let depth = 0;
  let inStr = false;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (inStr) {
      if (c === '\\') j++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return j + 1;
    }
  }
  return -1;
}

/**
 * Models often write TeX with single backslashes inside JSON ("\\frac", "\\times"). JSON would
 * read \f, \t, \b, \r, \n as control characters ("\\times" → TAB + "imes") and reject \s, \c,
 * \d… as invalid escapes. Inside string literals: a backslash that starts a TeX command (a letter
 * followed by more letters) or an invalid escape is doubled; real JSON escapes are kept.
 */
export function repairEscapes(json) {
  let out = '';
  let inStr = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (!inStr) { if (c === '"') inStr = true; out += c; continue; }
    if (c === '"') { inStr = false; out += c; continue; }
    if (c !== '\\') { out += c; continue; }
    const n = json[i + 1] ?? '';
    if (n === '\\' || n === '"' || n === '/') { out += c + n; i++; continue; }
    if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(json.slice(i + 2, i + 6))) { out += c; continue; }
    if ('bfnrt'.includes(n) && n !== '' && !/[A-Za-z]/.test(json[i + 2] ?? '')) { out += c; continue; } // real \n, \t …
    out += '\\\\'; // TeX command or invalid escape → literal backslash
  }
  return out;
}

/**
 * Find complete tags in `text`, in order.
 * Returns [{ start, end, data } | { start, end, error }]. A tag still being streamed is not returned.
 */
export function parseTags(text) {
  const s = String(text || '');
  const out = [];
  OPEN_RE.lastIndex = 0;
  let m;
  while ((m = OPEN_RE.exec(s))) {
    const start = m.index;
    const objStart = m.index + m[0].length;
    if (s[objStart] !== '{') continue;
    const objEnd = matchObject(s, objStart);
    if (objEnd < 0) break; // incomplete — wait for more text
    let k = objEnd;
    while (s[k] === ' ') k++;
    if (s[k] !== ']') { if (k >= s.length) break; continue; }
    const end = k + 1;
    try {
      const data = JSON.parse(repairEscapes(s.slice(objStart, objEnd)));
      out.push({ start, end, data });
    } catch (err) {
      out.push({ start, end, error: `bad JSON: ${err.message}` });
    }
    OPEN_RE.lastIndex = end;
  }
  return out;
}

/** Text without tags (and without a tag still being streamed), for transcripts/captions. */
export function stripTags(text) {
  const s = String(text || '');
  let out = '';
  let last = 0;
  for (const t of parseTags(s)) {
    out += s.slice(last, t.start);
    last = t.end;
  }
  let rest = s.slice(last);
  const open = rest.search(/\[board\b/i);
  if (open >= 0) rest = rest.slice(0, open);
  return (out + rest).replace(/\s+([.,!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

/** Stable id for a diagram node label. */
export const slug = (label) => {
  const s = String(label || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
  // Mermaid pitfalls: reserved words, and ids starting with o/x can turn "-->" into a circle/cross edge.
  if (!/^[a-z]/.test(s) || /^[ox]/.test(s) || ['end', 'graph', 'flowchart', 'subgraph', 'style', 'class', 'click', 'default'].includes(s)) return `n_${s || 'x'}`;
  return s;
};

const mermaidLabel = (s) => String(s).replace(/"/g, "'").replace(/[[\]{}()|<>]/g, ' ').trim();

/** "A > B; B > C: label" → Mermaid flowchart (nodes get slug ids, labels quoted). */
export function flowToMermaid(flow, dir = 'LR') {
  const d = ['LR', 'TD', 'TB', 'RL', 'BT'].includes(String(dir).toUpperCase()) ? String(dir).toUpperCase() : 'LR';
  const lines = [`flowchart ${d}`];
  const declared = new Set();
  const node = (label) => {
    const id = slug(label);
    if (declared.has(id)) return id;
    declared.add(id);
    return `${id}("${mermaidLabel(label)}")`;
  };
  for (const part of String(flow || '').split(/[;\n]/)) {
    const [edge, ...lab] = part.split(':');
    const names = edge.split('>').map((x) => x.trim()).filter(Boolean);
    if (!names.length) continue;
    if (names.length === 1) { lines.push(`  ${node(names[0])}`); continue; }
    const label = lab.join(':').trim();
    for (let i = 0; i < names.length - 1; i++) {
      const a = node(names[i]);
      const b = node(names[i + 1]);
      lines.push(`  ${a} -->${label && i === names.length - 2 ? `|${mermaidLabel(label)}|` : ''} ${b}`);
    }
  }
  return lines.length > 1 ? lines.join('\n') : '';
}

/** "a|b; c|d" → [['a','b'],['c','d']] */
export const rowsFromString = (rows) => String(rows || '').split(';').map((r) => r.split('|').map((c) => c.trim())).filter((r) => r.some(Boolean));

/** One tag's data → a board op (ops.js schema). Unknown shapes pass through for validation. */
export function tagToOp(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const op = { ...data };
  if (op.op === 'table' && typeof op.rows === 'string') op.rows = rowsFromString(op.rows);
  if (op.op === 'diagram' && !op.mermaid && op.flow) {
    op.mermaid = flowToMermaid(op.flow, op.dir);
    delete op.flow;
    delete op.dir;
  }
  if (op.node && ['highlight', 'circle', 'note'].includes(op.op) && !/^r\d+c\d+$/.test(op.node)) op.node = slug(op.node);
  if (op.op === 'question' && op.image) delete op.image; // images come from the camera, never from the model
  return op;
}

const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻', n: 'ⁿ' };
/** Plain-text maths for board text/notes: x^2 → x², 6^{10} → 6¹⁰, * → ×. */
export const prettyText = (s) => String(s ?? '')
  .replace(/\^\{([0-9n-]+)\}|\^([0-9n-]+)/g, (_, a, b) => [...(a ?? b)].map((c) => SUP[c] ?? c).join(''))
  .replace(/(\d)\s*\*\s*(\d)/g, '$1 × $2');

const TEX_WORDS = {
  sin: 'sin', cos: 'cos', tan: 'tan', log: 'log', ln: 'ln', lim: 'lim', int: '∫', sum: 'Σ', infty: '∞',
  pi: 'π', theta: 'θ', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', lambda: 'λ', mu: 'μ', sigma: 'σ',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', to: '→', rightarrow: '→', approx: '≈',
  times: '×', div: '÷', cdot: '·', pm: '±', circ: '°', degree: '°',
};
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉' };

/** Readable transcript text: no tags, TeX turned into plain symbols (\(6^6\) → 6⁶, \sin x → sin x). */
export function speechText(text) {
  let t = stripTags(text).replace(/\\[()[\]]/g, ' ');
  for (let k = 0; k < 3; k++) t = t.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)');
  t = t
    .replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^{}]*)\}/g, '$1')
    .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
    .replace(/\\([,;:!]|quad|qquad)/g, ' ')
    .replace(/\\(?:left|right)/g, '')
    .replace(/\\([a-zA-Z]+)/g, (m, w) => (TEX_WORDS[w] !== undefined ? `${TEX_WORDS[w]} ` : ''))
    .replace(/_\{?(\d)\}?/g, (m, d) => SUB[d])
    .replace(/\^\{([^{}0-9n-][^{}]*)\}/g, '^($1)')
    .replace(/\(([^()\s]{1,3})\)\/\(([^()\s]{1,3})\)/g, '$1/$2')
    .replace(/[{}]/g, '');
  return prettyText(t).replace(/(\S) ([⁰¹²³⁴⁵⁶⁷⁸⁹⁻ⁿ₀₁₂₃₄₅₆₇₈₉]+)/g, '$1$2').replace(/\s+([.,!?:)])/g, '$1').replace(/\(\s+/g, '(').replace(/\s{2,}/g, ' ').trim();
}

/**
 * TeX that is really a sentence ("\\text{Find the mean of 4, 8 and 12.}") → plain text, so it is drawn
 * in the board font instead of as a maths image. Real maths (fractions, powers, roots, \\ce …) → null.
 */
export function texAsProse(tex) {
  const s = String(tex ?? '').trim();
  if (!s) return null;
  const words = (s.match(/\\(?:text|textrm|mathrm)\{[^{}]*\}/g) || []).join(' ');
  const rest = s.replace(/\\(?:text|textrm|mathrm)\{[^{}]*\}/g, ' ');
  const letters = (x) => (x.match(/[A-Za-z]/g) || []).length;
  if (/\\(?:frac|dfrac|tfrac|sqrt|sum|int|prod|lim|over|ce|begin|left|right|binom|vec|overline|underline)\b|[\^_]/.test(rest)) return null;
  if (!words) {
    // plain words typed in maths mode: only when it reads like a sentence
    if (/\\[a-zA-Z]|[{}]/.test(s) || (s.match(/[A-Za-z]{3,}/g) || []).length < 3) return null;
  } else if (letters(words) < 12 || letters(rest) > letters(words) / 3) return null;
  const plain = s.replace(/\\(?:text|textrm|mathrm)\{([^{}]*)\}/g, '$1')
    .replace(/\\times/g, '×').replace(/\\div/g, '÷').replace(/\\cdot/g, '·')
    .replace(/\\[,;!:]|\\quad|\\qquad|~/g, ' ').replace(/\s+/g, ' ').trim();
  return /\\/.test(plain) ? null : prettyText(plain);
}
