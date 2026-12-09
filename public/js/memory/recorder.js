// Session recorder (Phase 6): turns what Aria puts on the board into small learning events and
// sends them to the server in batches. At the end the transcript goes to the summariser once (the
// server never stores it — D37). No images. opsToEvents is pure (unit tested).
import { prefs } from '../ui.js';

/** Anonymous id for this browser (no name, no account). */
export function studentId() {
  let id = prefs.get('student.id');
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
    id = crypto.randomUUID();
    prefs.set('student.id', id);
  }
  return id;
}

/**
 * Board ops → events. `lines` remembers math ids → tex so a later "box" becomes the answer.
 *   section → topic · question (text/tex) → question · math → step · box on a math line → answer
 */
export function opsToEvents(ops, lines = new Map(), now = Date.now()) {
  const out = [];
  for (const op of ops || []) {
    if (!op || typeof op !== 'object') continue;
    if (op.op === 'section' && (op.title || op.subject)) out.push({ kind: 'topic', data: { subject: op.subject, title: op.title } });
    else if (op.op === 'question' && (op.text || op.tex)) out.push({ kind: 'question', data: { text: op.text, tex: op.tex } });
    else if (op.op === 'math' && op.tex) {
      if (op.id) lines.set(op.id, op.tex);
      out.push({ kind: 'step', data: { tex: op.tex, note: op.note } });
    } else if (op.op === 'box' && lines.has(op.target)) out.push({ kind: 'answer', data: { tex: lines.get(op.target) } });
  }
  return out.map((e) => ({ ...e, ts: now }));
}

export class SessionRecorder {
  /** send/end(payload) → Promise; beacon(payload) → bool (end on page unload). */
  constructor({ send, end, beacon, interval = 4000 } = {}) {
    this.send = send;
    this.end = end;
    this.beacon = beacon;
    this.turns = [];
    this.interval = interval;
    this.sessionId = null;
    this.queue = [];
    this.lines = new Map();
    this.seen = new Set();
    this.timer = null;
  }

  start(sessionId) {
    this.stop();
    if (!sessionId) return;
    this.sessionId = sessionId;
    this.timer = setInterval(() => this.flush(), this.interval);
  }

  push(ops) {
    if (!this.sessionId) return;
    for (const e of opsToEvents(ops, this.lines)) {
      const key = `${e.kind}|${JSON.stringify(e.data)}`;
      if (this.seen.has(key)) continue; // re-delivered transcript, repeated box, …
      this.seen.add(key);
      this.queue.push(e);
    }
    if (this.queue.length >= 20) this.flush();
  }

  /** Latest transcript (normalised turns: { role, text }). */
  setTurns(turns) {
    if (this.sessionId && Array.isArray(turns)) this.turns = turns;
  }

  transcript() {
    return this.turns.filter((t) => (t.role === 'teacher' || t.role === 'student') && t.text).slice(-60)
      .map((t) => ({ role: t.role, text: String(t.text).slice(0, 600) }));
  }

  payload() {
    const events = this.queue.splice(0, 40);
    return events.length ? { student_id: studentId(), session_id: this.sessionId, events } : null;
  }

  async flush() {
    if (!this.sessionId) return;
    const p = this.payload();
    if (!p) return;
    try { await this.send(p); } catch (err) { console.warn('[memory] events not saved:', err.message); }
  }

  /** End of session (or page unload with beacon = true): last events + transcript → summary. */
  stop({ beacon = false } = {}) {
    clearInterval(this.timer);
    this.timer = null;
    if (this.sessionId) {
      const p = { student_id: studentId(), session_id: this.sessionId, events: this.queue.splice(0, 40), transcript: this.transcript() };
      if (beacon) this.beacon?.(p);
      else Promise.resolve(this.end?.(p)).catch((err) => console.warn('[memory] session end not saved:', err.message));
    }
    this.sessionId = null;
    this.turns = [];
    this.lines = new Map();
    this.seen = new Set();
  }
}
