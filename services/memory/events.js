// What a learning session records (Phase 6). Pure — unit tested (tests/memory.test.js).
// Only short structured facts: no images, no transcripts, no personal data.
//   topic    { subject, title }                  — a section Aria opened on the board
//   question { text | tex }                      — a problem she put on the board
//   step     { tex, note? }                      — one line of working
//   answer   { tex }                             — a line she boxed (final answer)
//   check    { status, firstErrorStep?, problem?, steps?, cause? } — notebook maths check (server only)
//   practice { kind, skill, focus?, count }       — a practice round started (server only, 6.4)

export const CLIENT_KINDS = ['topic', 'question', 'step', 'answer'];
export const MAX_EVENTS_PER_REQUEST = 40;
const CHECK_STATUSES = ['verified_correct', 'error_found', 'unsupported', 'no_work', 'unreadable'];

export const STUDENT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isStudentId = (v) => typeof v === 'string' && STUDENT_ID_RE.test(v);

const str = (v, max = 300) => {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim().slice(0, max);
  return t || undefined;
};
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

const SHAPES = {
  topic: (d) => { const r = compact({ subject: str(d.subject, 40), title: str(d.title, 120) }); return r.title || r.subject ? r : null; },
  question: (d) => { const r = compact({ text: str(d.text), tex: str(d.tex) }); return r.text || r.tex ? r : null; },
  step: (d) => { const r = compact({ tex: str(d.tex), note: str(d.note, 120) }); return r.tex ? r : null; },
  answer: (d) => { const r = compact({ tex: str(d.tex) }); return r.tex ? r : null; },
};

/**
 * Validate events sent by the browser. Unknown kinds and empty payloads are dropped; strings
 * are trimmed and capped; timestamps outside ±10 minutes of now become now.
 */
export function sanitizeEvents(list, now = Date.now()) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const e of list.slice(0, MAX_EVENTS_PER_REQUEST)) {
    if (!e || typeof e !== 'object' || !CLIENT_KINDS.includes(e.kind)) continue;
    const data = SHAPES[e.kind](e.data && typeof e.data === 'object' ? e.data : {});
    if (!data) continue;
    const ts = Number.isFinite(e.ts) && Math.abs(now - e.ts) < 10 * 60 * 1000 ? Math.round(e.ts) : now;
    out.push({ ts, kind: e.kind, data });
  }
  return out;
}

/** A notebook observation → one 'check' event (results only; the frame is never stored). */
export function checkEvent(obs, now = Date.now()) {
  if (!obs) return null;
  const mc = obs.mathCheck || {};
  const status = !obs.readable ? 'unreadable' : CHECK_STATUSES.includes(mc.status) ? mc.status : 'no_work';
  const data = compact({
    status,
    firstErrorStep: Number.isInteger(mc.firstErrorStep) ? mc.firstErrorStep : undefined,
    problem: str(obs.requestedQuestion?.statement || obs.problem),
    steps: Array.isArray(obs.steps) && obs.steps.length ? obs.steps.slice(0, 8).map((s) => str(String(s), 120)).filter(Boolean) : undefined,
    cause: str(obs.suspectedError?.description, 200),
  });
  return { ts: now, kind: 'check', data };
}
