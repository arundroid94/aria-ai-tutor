// TeachingBoard: turns teaching operations (ops.js) into content on the Excalidraw board.
//   validate → build content (text, typeset maths, diagrams, tables, crops) → layout (layout.js,
//   no overlaps) → draw through the sealed engine facade → gentle fade-in → camera follows.
// Keeps a registry of every object (id, kind, box, marked parts, diagram nodes) so later ops —
// and later the AI — can point at "m2", part "eq", node "P" or a region of a crop.
// Emits 'state' { state: 'idle'|'loading'|'ready'|'error', error? } and 'applied' { applied, rejected }.
import { validateOps, markEquals, normalizeMermaid, COLORS } from './ops.js';
import {
  L, createLayout, startSection, placeBlock, peekBlock, placeMath, placeNote, release, fitMain, wrapText, findOverlaps,
} from './layout.js';
import { renderTex } from './math-render.js';
import { prettyText, texAsProse } from './board-tags.js';
import { buildTemplate } from './templates/index.js';
import { partName } from './templates/svg.js';

const ENGINE_URL = '/vendor/excalidraw/board.js';
const INK = '#1e1e1e';
const MUTED = '#5c6370';
const ACCENT = '#4f46e5';
const FONT = { title: 30, question: 26, body: 24, hint: 21, note: 20, label: 16, table: 20 };
const LINE = 1.35;   // text line-height estimate (Excalidraw measures the real one)
const MATH_PX = 40;  // maths font size
const FOLLOW_SPAN = 620; // camera keeps the newest ~620 board units of the section in view

const log = (...a) => console.info('%c[board]', 'color:#6366F1;font-weight:600', ...a);

let ctx2d;
function measure(text, size) {
  ctx2d ??= document.createElement('canvas').getContext('2d');
  ctx2d.font = `${size}px Nunito, "Segoe UI", system-ui, sans-serif`;
  return ctx2d.measureText(text).width;
}
const textSize = (text, size) => {
  const lines = String(text).split('\n');
  return { w: Math.ceil(Math.max(...lines.map((l) => measure(l, size)))) + 4, h: Math.ceil(lines.length * size * LINE) };
};
const pad = (b, p) => ({ x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p });

export class TeachingBoard extends EventTarget {
  constructor(container) {
    super();
    this.container = container;
    this.state = 'idle';
    this.engine = null;
    this.queue = Promise.resolve();
    this._reset();
  }

  get ready() { return this.state === 'ready'; }

  _reset() {
    this.layout = createLayout();
    this.objects = new Map(); // id → { id, kind, box, elementIds, parts?, nodes?, section, text?, tex?, size? }
    this.marks = [];          // { refs: [ids], elementIds }
    this.sectionId = null;
  }

  async mount() {
    if (this.engine || this.state === 'loading') return this._mounting;
    this._set('loading');
    this._mounting = (async () => {
      try {
        window.EXCALIDRAW_ASSET_PATH ??= '/vendor/excalidraw/';
        const { mountBoard } = await import(ENGINE_URL);
        this.engine = await mountBoard(this.container, { readOnly: true, background: '#ffffff' });
        this._set('ready');
      } catch (err) {
        console.error('[board] engine failed to load', err);
        this._set('error', err);
      }
    })();
    return this._mounting;
  }

  /** Apply a batch of ops (serialised with earlier batches). Resolves { applied, rejected }. */
  apply(rawOps, { follow = true } = {}) {
    const run = async () => {
      if (!this.ready) await this.mount();
      if (!this.ready) return { applied: 0, rejected: [{ reason: 'board not ready' }] };
      const known = new Set(this.objects.keys());
      const { ops, rejected } = validateOps(rawOps, known);
      if (rejected.length) log('rejected', rejected.map((r) => r.reason));
      const added = [];
      let focus = null;
      let failed = 0;
      for (const op of ops) {
        try {
          const res = await this._apply(op);
          if (res?.ids) added.push(...res.ids);
          if (op.op === 'focus') focus = op;
        } catch (err) {
          console.warn('[board] op failed', op, err);
          failed += 1;
          rejected.push({ raw: op, reason: err.message });
        }
      }
      this._scheduleTextRefresh();
      if (focus) this._focus(focus.target);
      else if (follow && added.length) this._follow();
      const detail = { applied: ops.length - failed, rejected };
      this.dispatchEvent(new CustomEvent('applied', { detail }));
      return detail;
    };
    const p = this.queue.then(run);
    this.queue = p.catch(() => {});
    return p;
  }

  clear() { return this.apply([{ op: 'clear' }]); }

  /**
   * Screen area covered by an overlay (Aria's video PiP): { side: 'left'|'right', width px } or null.
   * The camera follow widens its view on that side so new content never lands underneath.
   */
  setReserve(r) {
    const changed = JSON.stringify(r) !== JSON.stringify(this.reserve || null);
    this.reserve = r || null;
    if (changed && this.ready && this.objects.size) this._follow();
  }

  /**
   * Text measured before the board font finished loading keeps a too-small width and gets clipped
   * ("Photosynthes"). Re-measure plain text elements with the real font once it is available
   * (after each batch and whenever the browser finishes loading fonts).
   */
  _scheduleTextRefresh() {
    clearTimeout(this._textTimer);
    this._textTimer = setTimeout(() => this._refreshText(), 250);
    if (!this._fontsHooked && document.fonts?.addEventListener) {
      this._fontsHooked = true;
      document.fonts.addEventListener('loadingdone', () => this._scheduleTextRefresh());
    }
  }

  _refreshText() {
    if (!this.ready || !document.fonts?.check?.('20px Nunito')) return;
    const patches = {};
    for (const el of this.engine.elements()) {
      if (el.type !== 'text' || !el.text) continue;
      const lines = el.text.split('\n');
      const size = el.height / (lines.length * LINE);
      if (!(size > 4)) continue;
      const w = Math.max(...lines.map((l) => measure(l, size)));
      if (Math.abs(w - el.width) > 1.5) {
        patches[el.id] = { width: w, ...(el.containerId ? { x: el.x - (w - el.width) / 2 } : {}) };
      }
    }
    if (Object.keys(patches).length) this.engine.update(patches);
  }

  /** Compact description of the board (for the teaching AI's context later). */
  describe() {
    return [...this.objects.values()].map((o) => ({
      id: o.id, kind: o.kind, section: o.section, ...(o.subject ? { subject: o.subject } : {}),
      ...(o.text ? { text: o.text } : {}), ...(o.tex ? { tex: o.tex } : {}),
      ...(o.parts ? { parts: Object.keys(o.parts) } : {}), ...(o.nodes ? { nodes: Object.keys(o.nodes) } : {}),
    }));
  }

  overlaps() { return findOverlaps(this.layout); }

  // ------------------------------------------------------------------ op handlers
  async _apply(op) {
    switch (op.op) {
      case 'section': return this._section(op);
      case 'question': return this._question(op);
      case 'math': return this._math(op);
      case 'text': return this._text(op);
      case 'diagram': return this._diagram(op);
      case 'table': return this._table(op);
      case 'graph': case 'numberline': case 'geometry': case 'forces':
      case 'circuit': case 'figure': case 'timeline': case 'sentence':
        return this._template(op);
      case 'highlight': return this._highlight(op);
      case 'circle': return this._circle(op);
      case 'tick': return this._tick(op);
      case 'note': return this._note(op);
      case 'arrow': return this._arrow(op);
      case 'box': return this._box(op);
      case 'focus': return null;
      case 'erase': return this._erase(op.target);
      case 'clear':
        this.engine.clear();
        this._reset();
        return null;
      default: return null;
    }
  }

  _register(obj, created) {
    const o = { section: this.sectionId, ...obj, elementIds: created.map((e) => e.id) };
    this.objects.set(o.id, o);
    return o;
  }

  _add(skeletons, { fade = true } = {}) {
    const finals = Object.fromEntries(skeletons.map((s) => [s.id, s.opacity ?? 100]));
    const created = this.engine.add(fade ? skeletons.map((s) => ({ ...s, opacity: 0 })) : skeletons);
    if (fade) this._fadeIn(created.map((e) => e.id), finals);
    return created;
  }

  _addImage(spec) {
    const created = this.engine.addImage({ ...spec });
    this._fadeIn(created.map((e) => e.id), {});
    return created;
  }

  /** Short fade-in so new content appears as Aria introduces it, not as a jump cut. */
  _fadeIn(ids, finals) {
    if (!ids.length) return;
    const steps = [0.35, 0.7, 1];
    this.engine.update(Object.fromEntries(ids.map((id) => [id, { opacity: Math.round(35 * ((finals[id] ?? 100) / 100)) }])));
    steps.forEach((k, i) => setTimeout(() => {
      const live = ids.filter((id) => this.engine.get(id));
      if (live.length) this.engine.update(Object.fromEntries(live.map((id) => [id, { opacity: Math.round(k * (finals[id] ?? 100)) }])));
    }, 70 * (i + 1)));
  }

  _section(op) {
    if (op.title) op = { ...op, title: wrapText(prettyText(op.title), L.MAIN_W, (s) => measure(s, FONT.title)) };
    const size = textSize(op.title || ' ', FONT.title);
    const pos = startSection(this.layout, op.title ? size.h : 0);
    this.sectionId = op.id;
    if (!op.title) return { ids: [] };
    const created = this._add([{ type: 'text', id: op.id, x: pos.x, y: pos.y, text: op.title, fontSize: FONT.title, strokeColor: ACCENT }]);
    this._register({ id: op.id, kind: 'section', box: { x: pos.x, y: pos.y, w: size.w, h: size.h }, text: op.title, subject: op.subject }, created);
    return { ids: created.map((e) => e.id) };
  }

  async _question(op) {
    // A sentence written as TeX (\text{…}) reads better in the board font than as a maths image.
    const prose = !op.image && op.tex ? texAsProse(op.tex) : null;
    if (prose) op = { ...op, tex: undefined, text: prose };
    const labelH = Math.ceil(FONT.label * LINE);
    const created = [];
    let box;
    let extra = {};
    if (op.image) {
      const fit = fitMain(op.image.width, op.image.height, L.MAIN_W);
      const b = placeBlock(this.layout, fit.w, fit.h + labelH + 6, { kind: 'question' });
      box = { x: b.x, y: b.y + labelH + 6, w: fit.w, h: fit.h };
      created.push(...this._addImage({ id: op.id, dataURL: op.image.dataURL, mimeType: op.image.dataURL.slice(5, op.image.dataURL.indexOf(';')), x: box.x, y: box.y, width: fit.w, height: fit.h }));
      created.push(...this._add([{ type: 'rectangle', id: `${op.id}-frame`, x: box.x - 1, y: box.y - 1, width: box.w + 2, height: box.h + 2, strokeColor: '#ced4da', strokeWidth: 1 }]));
      if (op.parts) extra = { parts: Object.fromEntries(Object.entries(op.parts).map(([k, r]) => [k, { x: box.x + r.x * box.w, y: box.y + r.y * box.h, w: r.w * box.w, h: r.h * box.h }])) };
    } else if (op.tex) {
      const m = await renderTex(op.tex, { size: MATH_PX });
      const fit = fitMain(m.width, m.height, L.MAIN_W - 32);
      const b = placeBlock(this.layout, fit.w + 32, fit.h + 24 + labelH + 6, { kind: 'question' });
      box = { x: b.x, y: b.y + labelH + 6, w: fit.w + 32, h: fit.h + 24 };
      created.push(...this._add([{ type: 'rectangle', id: `${op.id}-bg`, x: box.x, y: box.y, width: box.w, height: box.h, backgroundColor: '#f1f3f5', fillStyle: 'solid', strokeColor: '#dee2e6', strokeWidth: 1 }]));
      created.push(...this._addImage({ id: op.id, dataURL: m.dataURL, mimeType: 'image/svg+xml', x: box.x + 16, y: box.y + 12, width: fit.w, height: fit.h }));
      extra = { tex: op.tex, texOrigin: { x: box.x + 16, y: box.y + 12, scale: fit.scale, eq: false }, parts: this._absParts(m.parts, box.x + 16, box.y + 12, fit.scale) };
    } else {
      const text = wrapText(prettyText(op.text), L.MAIN_W - 32, (s) => measure(s, FONT.question));
      const size = textSize(text, FONT.question);
      const b = placeBlock(this.layout, size.w + 32, size.h + 24 + labelH + 6, { kind: 'question' });
      box = { x: b.x, y: b.y + labelH + 6, w: size.w + 32, h: size.h + 24 };
      created.push(...this._add([
        { type: 'rectangle', id: `${op.id}-bg`, x: box.x, y: box.y, width: box.w, height: box.h, backgroundColor: '#f1f3f5', fillStyle: 'solid', strokeColor: '#dee2e6', strokeWidth: 1 },
        { type: 'text', id: op.id, x: box.x + 16, y: box.y + 12, text, fontSize: FONT.question, strokeColor: INK },
      ]));
      extra = { text, size: FONT.question, textOrigin: { x: box.x + 16, y: box.y + 12 } };
    }
    created.push(...this._add([{ type: 'text', id: `${op.id}-label`, x: box.x, y: box.y - labelH - 6, text: op.label, fontSize: FONT.label, strokeColor: ACCENT }]));
    this._register({ id: op.id, kind: 'question', box, ...(op.image ? { image: true } : {}), ...extra }, created);
    return { ids: created.map((e) => e.id) };
  }

  async _math(op) {
    const prose = texAsProse(op.tex);
    if (prose) return this._text({ id: op.id, text: op.note ? `${prose} (${op.note})` : prose, style: 'body' });
    const tex = markEquals(op.tex);
    const m = await renderTex(tex, { size: MATH_PX });
    const fit = fitMain(m.width, m.height, L.MAIN_W - L.INDENT);
    const eqX = m.parts.eq ? (m.parts.eq.x + m.parts.eq.width / 2) * fit.scale : null;
    const box = placeMath(this.layout, fit.w, fit.h, eqX, { newBlock: op.block === 'new' });
    const created = this._addImage({ id: op.id, dataURL: m.dataURL, mimeType: 'image/svg+xml', x: box.x, y: box.y, width: fit.w, height: fit.h });
    const obj = this._register({ id: op.id, kind: 'math', box, tex: op.tex, texOrigin: { x: box.x, y: box.y, scale: fit.scale, eq: true }, parts: this._absParts(m.parts, box.x, box.y, fit.scale) }, created);
    const ids = created.map((e) => e.id);
    if (op.note) ids.push(...((await this._note({ target: op.id, text: op.note, color: 'blue' }))?.ids || []));
    return { ids, obj };
  }

  _text(op) {
    const size = op.style === 'heading' ? FONT.title - 4 : op.style === 'hint' ? FONT.hint : FONT.body;
    const maxW = op.style === 'hint' ? L.MAIN_W - 48 : L.MAIN_W;
    const text = wrapText(prettyText(op.text), maxW, (s) => measure(s, size));
    const t = textSize(text, size);
    const created = [];
    let box;
    if (op.style === 'hint') {
      box = placeBlock(this.layout, t.w + 32, t.h + 24, { kind: 'text' });
      created.push(...this._add([
        { type: 'rectangle', id: `${op.id}-bg`, x: box.x, y: box.y, width: box.w, height: box.h, backgroundColor: '#fff9db', fillStyle: 'solid', strokeColor: '#fab005', strokeWidth: 1 },
        { type: 'text', id: op.id, x: box.x + 16, y: box.y + 12, text, fontSize: size, strokeColor: '#7a5b00' },
      ]));
    } else {
      box = placeBlock(this.layout, t.w, t.h, { kind: 'text' });
      created.push(...this._add([{ type: 'text', id: op.id, x: box.x, y: box.y, text, fontSize: size, strokeColor: op.style === 'heading' ? ACCENT : INK }]));
    }
    const origin = op.style === 'hint' ? { x: box.x + 16, y: box.y + 12 } : { x: box.x, y: box.y };
    this._register({ id: op.id, kind: 'text', box, text, size, textOrigin: origin }, created);
    return { ids: created.map((e) => e.id) };
  }

  async _diagram(op) {
    const at = peekBlock(this.layout);
    const bounds = (els) => {
      const xs = els.flatMap((e) => [e.x, e.x + e.width]);
      const ys = els.flatMap((e) => [e.y, e.y + e.height]);
      return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    };
    const draw = (src) => this.engine.mermaid(src, { x: at.x, y: at.y, prefix: op.id, fontSize: 20 });
    // Fit the board: a long left-to-right chain becomes unreadably small; try the other direction
    // and keep whichever needs less shrinking (main column width × ~one screen height).
    const score = (b) => Math.max(b.w / L.MAIN_W, b.h / 640);
    let src = normalizeMermaid(op.mermaid);
    let created = await draw(src);
    let b = bounds(created);
    if (score(b) > 1.15) {
      const flipped = src.replace(/^(flowchart|graph)\s+(LR|RL|TD|TB|BT)/, (m0, kw, d) => `${kw} ${/LR|RL/.test(d) ? 'TD' : 'LR'}`);
      this.engine.remove(created.map((e) => e.id));
      const alt = await draw(flipped);
      const ab = bounds(alt);
      if (score(ab) < score(b)) { created = alt; b = ab; src = flipped; } else {
        this.engine.remove(alt.map((e) => e.id));
        created = await draw(src);
      }
    }
    const box = placeBlock(this.layout, b.w, b.h, { kind: 'diagram' });
    this._fadeIn(created.map((e) => e.id), {});
    const nodes = {};
    for (const e of created) {
      if (['rectangle', 'ellipse', 'diamond'].includes(e.type) && e.id.startsWith(`${op.id}-`)) nodes[e.id.slice(op.id.length + 1)] = e.id;
    }
    this._register({ id: op.id, kind: 'diagram', box, nodes, mermaid: src }, created);
    return { ids: created.map((e) => e.id) };
  }

  /** Subject-pack template → SVG image with named parts (graph curves, cell parts, forces…). */
  _template(op) {
    const t = buildTemplate(op);
    const fit = fitMain(t.w, t.h, L.MAIN_W);
    const box = placeBlock(this.layout, fit.w, fit.h, { kind: op.op });
    const dataURL = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(t.svg)))}`;
    const created = this._addImage({ id: op.id, dataURL, mimeType: 'image/svg+xml', x: box.x, y: box.y, width: fit.w, height: fit.h });
    const parts = Object.fromEntries(Object.entries(t.parts).map(([k, p]) => [k, { x: box.x + p.x * fit.scale, y: box.y + p.y * fit.scale, w: p.w * fit.scale, h: p.h * fit.scale }]));
    this._register({ id: op.id, kind: op.op, box, parts }, created);
    return { ids: created.map((e) => e.id) };
  }

  _table(op) {
    const cols = op.rows[0].length;
    const colW = Array.from({ length: cols }, (_, c) => Math.min(280, Math.max(...op.rows.map((r) => measure(r[c] || ' ', FONT.table))) + 36));
    const rowH = Math.ceil(FONT.table * LINE) + 22;
    const w = colW.reduce((a, b) => a + b, 0);
    const h = rowH * op.rows.length;
    const box = placeBlock(this.layout, w, h, { kind: 'table' });
    const sk = [];
    op.rows.forEach((row, r) => {
      let x = box.x;
      row.forEach((cell, c) => {
        const head = op.header && r === 0;
        sk.push({
          type: 'rectangle', id: `${op.id}-r${r}c${c}`, x, y: box.y + r * rowH, width: colW[c], height: rowH, roundness: null,
          strokeColor: '#adb5bd', strokeWidth: 1, backgroundColor: head ? '#e7f5ff' : '#ffffff', fillStyle: 'solid',
          ...(cell ? { label: { text: cell, fontSize: FONT.table, strokeColor: head ? '#1864ab' : INK } } : {}),
        });
        x += colW[c];
      });
    });
    const created = this._add(sk);
    const cells = {};
    op.rows.forEach((row, r) => row.forEach((_, c) => { cells[`r${r}c${c}`] = `${op.id}-r${r}c${c}`; }));
    this._register({ id: op.id, kind: 'table', box, nodes: cells, rows: op.rows }, created);
    return { ids: created.map((e) => e.id) };
  }

  // ------------------------------------------------------------------ annotations
  /** Resolve a target (+ part / node / region) to a box on the board. */
  async _resolve(op) {
    const o = this.objects.get(op.target);
    if (!o) throw new Error(`target ${op.target} missing`);
    if (op.node) {
      const elId = o.nodes?.[op.node];
      const el = elId && this.engine.get(elId);
      if (!el) throw new Error(`node "${op.node}" not in ${o.id}`);
      return { o, box: { x: el.x, y: el.y, w: el.width, h: el.height }, elId };
    }
    if (op.region && o.box) {
      return { o, box: { x: o.box.x + op.region.x * o.box.w, y: o.box.y + op.region.y * o.box.h, w: op.region.w * o.box.w, h: op.region.h * o.box.h } };
    }
    if (op.part) {
      if (o.parts?.[op.part]) return { o, box: o.parts[op.part] };
      if (o.parts?.[partName(op.part)]) return { o, box: o.parts[partName(op.part)] };
      if (o.text && o.textOrigin) {
        const b = this._textPart(o, op.part);
        if (b) return { o, box: b };
      }
      if (o.tex && o.texOrigin) {
        const b = await this._texPart(o, op.part);
        if (b) return { o, box: b };
      }
      throw new Error(`part "${op.part}" not found in ${o.id}`);
    }
    return { o, box: o.box };
  }

  /** Box of the first occurrence of `part` inside a text object (canvas-measured). */
  _textPart(o, part) {
    const lines = o.text.split('\n');
    for (const [i, line] of lines.entries()) {
      const at = line.indexOf(part);
      if (at < 0) continue;
      return {
        x: o.textOrigin.x + measure(line.slice(0, at), o.size),
        y: o.textOrigin.y + i * o.size * LINE,
        w: measure(part, o.size),
        h: o.size * LINE,
      };
    }
    return null;
  }

  /**
   * Box of a TeX substring (e.g. "+ 5" in "2x + 5 = 15"): re-typeset offscreen with that span
   * marked by \cssId and measure it at the same scale/position as the drawn image.
   */
  async _texPart(o, part) {
    const tex = o.texOrigin.eq ? markEquals(o.tex) : o.tex;
    const want = String(part).replace(/\s+/g, '');
    if (!want) return null;
    const pattern = new RegExp(want.split('').map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'));
    const m = pattern.exec(tex);
    if (!m) return null;
    const span = m[0];
    let depth = 0;
    for (const c of span) { if (c === '{') depth++; else if (c === '}') depth--; if (depth < 0) return null; }
    if (depth !== 0) return null;
    const marked = `${tex.slice(0, m.index)}\\cssId{hlpart}{${span}}${tex.slice(m.index + span.length)}`;
    const r = await renderTex(marked, { size: MATH_PX });
    const p = r.parts.hlpart;
    if (!p) return null;
    const { x, y, scale } = o.texOrigin;
    return { x: x + p.x * scale, y: y + p.y * scale, w: p.width * scale, h: p.height * scale };
  }

  _absParts(parts, x, y, s) {
    return Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, { x: x + p.x * s, y: y + p.y * s, w: p.width * s, h: p.height * s }]));
  }

  _mark(refs, skeletons) {
    const created = this._add(skeletons);
    const ids = created.map((e) => e.id);
    this.marks.push({ refs, elementIds: ids });
    return { ids };
  }

  _uid(kind) { this._seq = (this._seq || 0) + 1; return `${kind}-${this._seq}`; }

  async _highlight(op) {
    const { o, box, elId } = await this._resolve(op);
    const c = COLORS[op.color];
    if (elId) { // diagram node / table cell: recolour in place
      this.engine.update({ [elId]: { backgroundColor: c.fill, fillStyle: 'solid', strokeColor: c.stroke, strokeWidth: 3 } });
      return { ids: [] };
    }
    const b = pad(box, 6);
    return this._mark([o.id], [{ type: 'rectangle', id: this._uid('hl'), x: b.x, y: b.y, width: b.w, height: b.h, backgroundColor: c.fill, fillStyle: 'solid', strokeColor: c.stroke, strokeWidth: 2, opacity: 45, roundness: { type: 3 } }]);
  }

  async _circle(op) {
    const { o, box } = await this._resolve(op);
    const b = pad(box, Math.max(10, Math.min(box.w, box.h) * 0.25));
    return this._mark([o.id], [{ type: 'ellipse', id: this._uid('ci'), x: b.x, y: b.y, width: b.w, height: b.h, strokeColor: COLORS[op.color].stroke, strokeWidth: 3, backgroundColor: 'transparent' }]);
  }

  async _tick(op) {
    const { o, box } = await this._resolve(op);
    const size = Math.round(Math.min(44, Math.max(22, box.h * 0.9)));
    return this._mark([o.id], [{ type: 'text', id: this._uid('tk'), x: box.x + box.w + 8, y: box.y + box.h / 2 - size * 0.62, text: '✓', fontSize: size, strokeColor: COLORS[op.color].stroke }]);
  }

  async _box(op) {
    const { o, box } = await this._resolve(op);
    const b = pad(box, 10);
    return this._mark([o.id], [{ type: 'rectangle', id: this._uid('bx'), x: b.x, y: b.y, width: b.w, height: b.h, strokeColor: COLORS[op.color].stroke, strokeWidth: 3, backgroundColor: 'transparent', roundness: { type: 3 } }]);
  }

  async _note(op) {
    const { o, box } = await this._resolve(op);
    const text = wrapText(prettyText(op.text), L.NOTE_W, (s) => measure(s, FONT.note));
    const t = textSize(text, FONT.note);
    const color = COLORS[op.color]?.stroke || MUTED;
    // A section wider than the main column (e.g. a big diagram) would push side notes far right
    // and shrink the whole view: put the note just below the content instead.
    const wide = (this.layout.section?.mainRight ?? 0) > L.x0 + L.MAIN_W + 60;
    if (wide) {
      const nb = placeBlock(this.layout, t.w, t.h, { kind: 'note' });
      const sk = [{ type: 'text', id: this._uid('nt'), x: nb.x, y: nb.y, text, fontSize: FONT.note, strokeColor: color }];
      const fromX = box.x + box.w / 2;
      const fromY = box.y + box.h + 6;
      if (nb.y - fromY > 20) sk.push({ type: 'line', id: this._uid('ln'), x: fromX, y: fromY, width: nb.x + 12 - fromX, height: nb.y - 6 - fromY, strokeColor: color, strokeWidth: 1, strokeStyle: 'dashed' });
      return this._mark([o.id], sk);
    }
    const nb = placeNote(this.layout, box, t.w, t.h);
    const sk = [{ type: 'text', id: this._uid('nt'), x: nb.x, y: nb.y, text, fontSize: FONT.note, strokeColor: color }];
    const fromX = box.x + box.w + 8;
    const midY = box.y + box.h / 2;
    if (nb.x - fromX > 24) {
      sk.push({ type: 'line', id: this._uid('ln'), x: fromX, y: midY, width: nb.x - 8 - fromX, height: nb.y + t.h / 2 - midY, strokeColor: color, strokeWidth: 1, strokeStyle: 'dashed' });
    }
    return this._mark([o.id], sk);
  }

  _arrow(op) {
    const A = this.objects.get(op.from).box;
    const B = this.objects.get(op.to).box;
    let x; let y; let dx; let dy;
    if (B.y >= A.y + A.h && B.y - (A.y + A.h) < 44) { // consecutive lines: arrow down the left margin
      x = Math.min(A.x, B.x) - 44; y = A.y + A.h / 2; dx = 0; dy = B.y + B.h / 2 - y;
    } else if (B.y >= A.y + A.h) { // B below A: bottom-centre → top-centre
      x = A.x + A.w / 2; y = A.y + A.h + 6; dx = B.x + B.w / 2 - x; dy = B.y - 6 - y;
    } else if (A.y >= B.y + B.h) {
      x = A.x + A.w / 2; y = A.y - 6; dx = B.x + B.w / 2 - x; dy = B.y + B.h + 6 - y;
    } else { // side by side
      const leftToRight = B.x >= A.x;
      x = leftToRight ? A.x + A.w + 6 : A.x - 6; y = A.y + A.h / 2;
      dx = (leftToRight ? B.x - 6 : B.x + B.w + 6) - x; dy = B.y + B.h / 2 - y;
    }
    return this._mark([op.from, op.to], [{
      type: 'arrow', id: this._uid('ar'), x, y, width: dx, height: dy, strokeColor: ACCENT, strokeWidth: 2,
      ...(op.label ? { label: { text: op.label, fontSize: FONT.label, strokeColor: ACCENT } } : {}),
    }]);
  }

  _erase(id) {
    const o = this.objects.get(id);
    if (!o) return null;
    const ids = [...o.elementIds];
    this.marks = this.marks.filter((m) => {
      if (!m.refs.includes(id)) return true;
      ids.push(...m.elementIds);
      return false;
    });
    this.engine.remove(ids);
    if (o.box) release(this.layout, o.box);
    this.objects.delete(id);
    return null;
  }

  // ------------------------------------------------------------------ camera
  /** Keep the newest content of the current section in view (with earlier context above). */
  _follow() {
    const sec = this.layout.section;
    if (!sec) return;
    const items = this.layout.items.filter((it) => it.y >= sec.top - 1 && it.w > 0);
    if (!items.length) return;
    // Full section width (side notes included); vertically the newest FOLLOW_SPAN units.
    const left = Math.min(...items.map((i) => i.x)) - 12;
    const right = Math.max(...items.map((i) => i.x + i.w)) + 12;
    const bottom = Math.max(...items.map((i) => i.y + i.h)) + 12;
    const top = Math.max(sec.top - 8, bottom - FOLLOW_SPAN);
    if (this.engine.fitRect) {
      let x = left; let w = right - left; const h = bottom - top;
      const r = this.reserve;
      if (r?.width) {
        // Zoom the content would get, then widen the view by the overlay's width at that zoom.
        const { width: vw, height: vh } = this.container.getBoundingClientRect();
        if (vw > r.width + 120) {
          const z = Math.min(1, (vw - 56 - r.width) / w, (vh - 56) / h);
          const extra = r.width / z;
          if (r.side === 'left') x -= extra;
          w += extra;
        }
      }
      this.engine.fitRect({ x, y: top, w, h });
      return;
    }
    // Older engine bundle: fit to the newest objects.
    const inSection = [...this.objects.values()].filter((o) => o.section === this.sectionId && o.box && o.box.y + o.box.h >= top);
    const ids = inSection.flatMap((o) => o.elementIds);
    for (const m of this.marks) if (m.refs.some((r) => inSection.some((o) => o.id === r))) ids.push(...m.elementIds);
    this.engine.scrollTo(ids, { animate: true, duration: 550 });
  }

  _focus(target) {
    if (!target) return this._follow();
    const o = this.objects.get(target);
    if (o) this.engine.scrollTo(o.elementIds, { animate: true, duration: 550 });
  }

  _set(state, error) {
    this.state = state;
    this.dispatchEvent(new CustomEvent('state', { detail: { state, error } }));
  }
}
