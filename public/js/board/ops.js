// Teaching-board operations: the contract between whoever teaches (demo lessons now, the AI
// teaching orchestrator later) and the board. Content + intent only — never coordinates; the
// layout engine decides where things go. Pure — unit tested (tests/board-ops.test.js).
//
//   section    { id, title, subject? }                new problem/topic area below earlier work
//   question   { id, text | tex | image:{dataURL,width,height}, label? }   shown instantly
//   math       { id, tex, note?, block?:'new'|'continue' }  derivation line, '=' aligned per block
//   text       { id, text, style?:'heading'|'body'|'hint' }
//   diagram    { id, mermaid }                        flowchart → native shapes (auto layout)
//   table      { id, rows:[[cell,…],…], header?:true }
//   graph | numberline | geometry | forces | circuit | figure | timeline | sentence
//              { id, …data } subject-pack templates (templates/index.js), image + named parts
//   highlight  { target, part?, node?, region?, color? } mark an object / a part / a diagram node
//   circle     { target, part?, region?, color? }
//   tick       { target, part?, region?, color? }       ✓ beside the target (e.g. a correct line of working)
//   note       { target, text, part?, node?, region?, color? }  side annotation next to the target
//   arrow      { from, to, label? }
//   box        { target, color? }                      e.g. the final answer
//   focus      { target? }                             bring into view (default: current section)
//   erase      { target }   clear {}
//
// part   = a marked TeX part name (\cssId) for maths, or a substring for text
// node   = a diagram node id (Mermaid node name)
// region = { x, y, w, h } fractions of an image (e.g. a word Vision AI located on a camera crop)

// Subject-pack templates (Phase 4.4) and the data fields each accepts (strings, compact forms).
export const TEMPLATE_FIELDS = Object.freeze({
  graph: ['fn', 'x', 'y', 'points'],
  numberline: ['min', 'max', 'points', 'shade', 'open'],
  geometry: ['shape', 'labels', 'sides', 'angles'],
  forces: ['body', 'forces'],
  circuit: ['parts', 'components'],
  figure: ['name', 'labels'],
  timeline: ['events'],
  sentence: ['text', 'marks'],
});
export const OPS = Object.freeze(['section', 'question', 'math', 'text', 'diagram', 'table', ...Object.keys(TEMPLATE_FIELDS), 'highlight', 'circle', 'tick', 'note', 'arrow', 'box', 'focus', 'erase', 'clear']);
export const COLORS = Object.freeze({
  yellow: { fill: '#ffec99', stroke: '#f08c00' },
  green: { fill: '#d3f9d8', stroke: '#2f9e44' },
  red: { fill: '#ffe3e3', stroke: '#e03131' },
  blue: { fill: '#d0ebff', stroke: '#1971c2' },
  purple: { fill: '#e5dbff', stroke: '#6741d9' },
});
const TEXT_STYLES = ['heading', 'body', 'hint'];
const ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const MAX = { text: 400, tex: 300, mermaid: 1500, title: 80, note: 120, label: 40, rows: 12, cols: 5, cell: 60 };

const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n);
const colorOf = (c, fallback) => (COLORS[c] ? c : fallback);
const region = (r) => {
  if (!r || typeof r !== 'object') return null;
  const n = (v) => Math.min(1, Math.max(0, Number(v)));
  const out = { x: n(r.x), y: n(r.y), w: n(r.w), h: n(r.h) };
  return Object.values(out).every(Number.isFinite) && out.w > 0 && out.h > 0 ? out : null;
};

/**
 * Validate one op against the ids currently on the board (`known`, updated in place).
 * Returns { op } or { error }.
 */
export function validateOp(raw, known) {
  if (!raw || typeof raw !== 'object') return { error: 'not an object' };
  const op = String(raw.op || '');
  if (!OPS.includes(op)) return { error: `unknown op "${raw.op}"` };
  const newId = () => {
    const id = String(raw.id ?? '');
    if (!ID_RE.test(id)) return { error: `${op}: invalid id "${raw.id}"` };
    if (known.has(id)) return { error: `${op}: id "${id}" already on the board` };
    known.add(id);
    return { id };
  };
  const target = (key = 'target') => {
    const id = String(raw[key] ?? '');
    return known.has(id) ? id : null;
  };

  switch (op) {
    case 'section': {
      const r = newId(); if (r.error) return r;
      const subject = clip(raw.subject, 30);
      return { op: { op, id: r.id, title: clip(raw.title, MAX.title), ...(subject ? { subject } : {}) } };
    }
    case 'question': {
      const image = raw.image && typeof raw.image === 'object' && /^data:image\/(png|jpeg|webp|svg\+xml)[;,]/.test(String(raw.image.dataURL || ''))
        ? { dataURL: String(raw.image.dataURL), width: Math.max(1, Number(raw.image.width) || 0), height: Math.max(1, Number(raw.image.height) || 0) } : null;
      const text = clip(raw.text, MAX.text);
      const tex = clip(raw.tex, MAX.tex);
      if (!image && !text && !tex) return { error: 'question: needs text, tex or image' };
      const r = newId(); if (r.error) return r;
      // Named regions of an image (e.g. step1…stepN of a photo of the student's working).
      const parts = {};
      if (image && raw.parts && typeof raw.parts === 'object') {
        for (const [k, v] of Object.entries(raw.parts).slice(0, 30)) {
          const reg = region(v);
          if (/^[A-Za-z0-9_-]{1,16}$/.test(k) && reg) parts[k] = reg;
        }
      }
      return { op: { op, id: r.id, ...(image ? { image, ...(Object.keys(parts).length ? { parts } : {}) } : tex ? { tex } : { text }), label: clip(raw.label ?? 'Question', MAX.label) } };
    }
    case 'math': {
      const tex = clip(raw.tex, MAX.tex);
      if (!tex) return { error: 'math: needs tex' };
      const r = newId(); if (r.error) return r;
      const note = clip(raw.note, MAX.note);
      return { op: { op, id: r.id, tex, block: raw.block === 'new' ? 'new' : 'continue', ...(note ? { note } : {}) } };
    }
    case 'text': {
      const text = clip(raw.text, MAX.text);
      if (!text) return { error: 'text: needs text' };
      const r = newId(); if (r.error) return r;
      return { op: { op, id: r.id, text, style: TEXT_STYLES.includes(raw.style) ? raw.style : 'body' } };
    }
    case 'diagram': {
      const mermaid = String(raw.mermaid ?? '').slice(0, MAX.mermaid).trim();
      if (!/^(flowchart|graph)\s+(TB|TD|BT|LR|RL)\b/.test(mermaid)) return { error: 'diagram: mermaid must be a flowchart (flowchart LR|TD …)' };
      const r = newId(); if (r.error) return r;
      return { op: { op, id: r.id, mermaid } };
    }
    case 'table': {
      const rows = (Array.isArray(raw.rows) ? raw.rows : []).slice(0, MAX.rows)
        .map((row) => (Array.isArray(row) ? row : []).slice(0, MAX.cols).map((c) => clip(c, MAX.cell)));
      const cols = Math.max(0, ...rows.map((r) => r.length));
      if (!rows.length || !cols) return { error: 'table: needs rows' };
      const r = newId(); if (r.error) return r;
      return { op: { op, id: r.id, rows: rows.map((row) => [...row, ...Array(cols - row.length).fill('')]), header: raw.header !== false } };
    }
    case 'graph': case 'numberline': case 'geometry': case 'forces':
    case 'circuit': case 'figure': case 'timeline': case 'sentence': {
      const data = {};
      for (const k of TEMPLATE_FIELDS[op]) if (raw[k] !== undefined && raw[k] !== null) data[k] = clip(raw[k], 500);
      if (!Object.keys(data).length) return { error: `${op}: no data` };
      const r = newId(); if (r.error) return r;
      return { op: { op, id: r.id, ...data } };
    }
    case 'highlight':
    case 'tick':
    case 'circle': {
      const t = target();
      if (!t) return { error: `${op}: target "${raw.target}" not on the board` };
      const part = clip(raw.part, 60);
      const node = clip(raw.node, 40);
      const reg = region(raw.region);
      return { op: { op, target: t, ...(part ? { part } : {}), ...(node ? { node } : {}), ...(reg ? { region: reg } : {}), color: colorOf(raw.color, op === 'circle' ? 'red' : op === 'tick' ? 'green' : 'yellow') } };
    }
    case 'note': {
      const t = target();
      if (!t) return { error: `note: target "${raw.target}" not on the board` };
      const text = clip(raw.text, MAX.note);
      if (!text) return { error: 'note: needs text' };
      const part = clip(raw.part, 60);
      const node = clip(raw.node, 40);
      const reg = region(raw.region);
      return { op: { op, target: t, text, ...(part ? { part } : {}), ...(node ? { node } : {}), ...(reg ? { region: reg } : {}), color: colorOf(raw.color, 'blue') } };
    }
    case 'arrow': {
      const from = target('from');
      const to = target('to');
      if (!from || !to || from === to) return { error: 'arrow: needs two different objects on the board' };
      const label = clip(raw.label, MAX.label);
      return { op: { op, from, to, ...(label ? { label } : {}) } };
    }
    case 'box': {
      const t = target();
      if (!t) return { error: `box: target "${raw.target}" not on the board` };
      return { op: { op, target: t, color: colorOf(raw.color, 'green') } };
    }
    case 'focus': {
      const t = raw.target === undefined ? null : target();
      if (raw.target !== undefined && !t) return { error: `focus: target "${raw.target}" not on the board` };
      return { op: { op, ...(t ? { target: t } : {}) } };
    }
    case 'erase': {
      const t = target();
      if (!t) return { error: `erase: target "${raw.target}" not on the board` };
      known.delete(t);
      return { op: { op, target: t } };
    }
    case 'clear':
      known.clear();
      return { op: { op } };
    default:
      return { error: 'unsupported' };
  }
}

/** Validate a batch. Returns { ops, rejected: [{ raw, reason }] }. */
export function validateOps(list, known) {
  const ops = [];
  const rejected = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const r = validateOp(raw, known);
    if (r.op) ops.push(r.op); else rejected.push({ raw, reason: r.error });
  }
  return { ops, rejected };
}

/** Ensure a TeX line has an '=' marker for alignment: first top-level '=' → \cssId{eq}{=}. */
export function markEquals(tex) {
  if (/\\cssId\{eq\}/.test(tex)) return tex;
  let depth = 0;
  for (let i = 0; i < tex.length; i++) {
    const c = tex[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '=' && depth === 0 && tex[i - 1] !== '\\') return `${tex.slice(0, i)}\\cssId{eq}{=}${tex.slice(i + 1)}`;
  }
  return tex;
}

/** Circle-shaped Mermaid nodes wrap long words; render them as rounded rectangles instead. */
export const normalizeMermaid = (src) => String(src).replace(/\(\(\s*([^()]+?)\s*\)\)/g, '($1)');

/** Board id of the question shown from a camera observation (shared by browser and server). */
export const boardIdForObservation = (obsId) => `nbq${String(obsId || '').replace(/[^A-Za-z0-9]/g, '').slice(-24)}`;
