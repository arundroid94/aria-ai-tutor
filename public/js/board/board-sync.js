// BoardSync: keeps the board in step with what Aria says.
//   1. [board {...}] tags in her reply are applied as her transcript arrives (TTS skips them).
//   2. Equations she says but forgot to tag ("y = 10 - 6 = 4") are written as maths lines too,
//      so every step she speaks is on the board. A tag for the same equation reuses that line.
// Processing is incremental per teacher turn (by character offset): nothing is applied twice,
// re-delivered transcripts are ignored, and an interrupted turn only ever contains what was
// spoken. Pure logic around an injected `apply(ops)` — unit tested (tests/board-sync.test.js).
import { parseTags, tagToOp, speechText } from './board-tags.js';
import { extractMath, toTex, normMath } from './speech-math.js';

const CONTENT = new Set(['section', 'question', 'math', 'text', 'diagram', 'table', 'graph', 'numberline', 'geometry', 'forces', 'circuit', 'figure', 'timeline', 'sentence']);
const REFS = ['target', 'from', 'to'];
const END = 1;
const INTERRUPTED = 2;

export class BoardSync {
  constructor({ apply, log = () => {}, captureSpokenMath = true }) {
    this.apply = apply;
    this.log = log;
    this.captureSpokenMath = captureSpokenMath;
    this.reset();
  }

  reset() {
    this.turns = new Map();   // teacher turn id → { offset, aliases: Map }
    this.ids = new Set();     // ids on the board created through this sync
    this.math = new Map();    // normalised maths → board id (dedupe spoken vs tagged)
    this.autoSeq = 0;
    this.hasSection = false;
  }

  /** Full transcript (normalized turns: { id, role, raw, status }). Returns the ops sent. */
  onTranscript(turns) {
    const batch = [];
    for (const t of turns) {
      if (t.role !== 'teacher' || !t.raw) continue;
      if (!this.turns.has(t.id)) this.turns.set(t.id, { offset: 0, aliases: new Map() });
      const st = this.turns.get(t.id);
      const finished = t.status === END || t.status === INTERRUPTED;
      batch.push(...this._process(t.raw, st, finished));
    }
    if (batch.length) this.apply(batch);
    return batch;
  }

  /** Walk raw[offset:] as text / tag segments; stop where content is still incomplete. */
  _process(raw, st, finished) {
    const ops = [];
    const rest = raw.slice(st.offset);
    const tags = parseTags(rest);
    const segs = [];
    let at = 0;
    for (const tag of tags) {
      if (tag.start > at) segs.push({ kind: 'text', s: rest.slice(at, tag.start), end: tag.start });
      segs.push({ kind: 'tag', tag, end: tag.end });
      at = tag.end;
    }
    // Trailing text: hold back an unfinished tag, and the last sentence until more arrives.
    let tail = rest.slice(at);
    const open = tail.search(/\[board\b/i);
    if (open >= 0) tail = tail.slice(0, open);
    if (tail) segs.push({ kind: 'text', s: tail, end: at + tail.length, trailing: open < 0 });

    let consumed = 0;
    for (const [i, seg] of segs.entries()) {
      if (seg.kind === 'tag') {
        if (seg.tag.error) this.log('bad tag', seg.tag.error);
        else {
          const op = this._prepare(tagToOp(seg.tag.data), st);
          if (op) ops.push(op);
        }
        consumed = seg.end;
        continue;
      }
      // Text: only sentences that are complete AND followed by something (next text, a tag that
      // already arrived, or the end of the turn) — so a tag for the same equation can be seen first.
      const isLast = i === segs.length - 1;
      let usable = seg.s;
      if (isLast && !finished) {
        const cut = Math.max(seg.s.lastIndexOf('. '), seg.s.lastIndexOf('? '), seg.s.lastIndexOf('! '));
        usable = cut >= 0 ? seg.s.slice(0, cut + 1) : '';
      }
      if (!usable.trim()) { if (!isLast || finished) consumed = seg.end; continue; }
      const upcoming = this._upcomingMath(segs, i);
      if (this.captureSpokenMath) ops.push(...this._spokenMath(usable, upcoming));
      consumed = usable === seg.s ? seg.end : seg.end - seg.s.length + usable.length;
    }
    st.offset += consumed;
    return ops;
  }

  /** Normalised maths of tags that directly follow text segment i (before the next text). */
  _upcomingMath(segs, i) {
    const set = new Set();
    for (let j = i + 1; j < segs.length && segs[j].kind === 'tag'; j++) {
      const d = segs[j].tag.data;
      if (d && (d.op === 'math' || d.op === 'question') && d.tex) set.add(normMath(d.tex));
    }
    return set;
  }

  _spokenMath(text, upcoming) {
    const ops = [];
    // Sentences with LaTeX in them can't be turned back into reliable maths (that produced
    // "v = x/1 +² x" from an integral) — only plain written maths is captured.
    const sentences = text.split(/(?<=[.!?])\s+/).filter((t) => !/[\\_{}]/.test(t));
    for (const expr of sentences.flatMap((t) => extractMath(speechText(t)))) {
      const key = normMath(toTex(expr));
      if (this.math.has(key) || upcoming.has(key)) continue;
      // Contained in something already on the board (e.g. "y = 10 - 6" inside "y = 10 - 6 = 4")?
      if ([...this.math.keys()].some((k) => k.includes(key))) continue;
      const id = `said${++this.autoSeq}`;
      this.ids.add(id);
      this.math.set(key, id);
      ops.push({ op: 'math', id, tex: toTex(expr) });
    }
    return ops;
  }

  _prepare(op, st) {
    if (!op || typeof op.op !== 'string') return null;
    const alias = st.aliases;
    const out = { ...op };
    for (const k of REFS) if (out[k] && alias.has(out[k])) out[k] = alias.get(out[k]);
    if (out.op === 'clear') {
      this.ids.clear();
      this.math.clear();
      alias.clear();
      this.hasSection = false;
      return out;
    }
    if (out.op === 'section') this.hasSection = true;
    if (out.op === 'erase' && out.target) {
      this.ids.delete(out.target);
      for (const [k, v] of this.math) if (v === out.target) this.math.delete(k);
      return out;
    }
    if (!CONTENT.has(out.op) || typeof out.id !== 'string') return out;
    // A tagged equation that is already on the board (spoken earlier) → point the id at it.
    if ((out.op === 'math' || out.op === 'question') && out.tex) {
      const key = normMath(out.tex);
      const existing = this.math.get(key);
      if (existing && out.op === 'math') { alias.set(out.id, existing); return null; }
      this.math.set(key, out.id);
    }
    if (this.ids.has(out.id)) {
      let n = 2;
      while (this.ids.has(`${out.id}_${n}`)) n++;
      alias.set(out.id, `${out.id}_${n}`);
      if (out.tex) this.math.set(normMath(out.tex), `${out.id}_${n}`);
      out.id = `${out.id}_${n}`;
    }
    this.ids.add(out.id);
    return out;
  }
}
