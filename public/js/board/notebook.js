// Notebook on the board (Phase 4.3): from one camera observation decide what goes on the board —
// a photo of the question, a photo of the student's working with one named region per line
// (step1…stepN), and marks that follow the EXACT maths check (✓ on correct lines, red circle on
// the first mistake). Shared by the browser (builds the ops) and the server (tells Aria exactly
// what is on the board), so both always agree. Pure — unit tested (tests/notebook.test.js).
import { boardIdForObservation } from './ops.js';

const PAD = 0.02;

const clamp01 = (n) => Math.min(1, Math.max(0, n));
/** Grow a fractional box by PAD on each side, clamped to the image. */
export function padBox(b, pad = PAD) {
  if (!b) return null;
  const x = clamp01(b.x - pad);
  const y = clamp01(b.y - pad);
  return { x, y, w: clamp01(b.x + b.w + pad) - x, h: clamp01(b.y + b.h + pad) - y };
}
const union = (boxes) => {
  const bs = boxes.filter(Boolean);
  if (!bs.length) return null;
  const x = Math.min(...bs.map((b) => b.x));
  const y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
};
/** Box `b` relative to container `c` (both fractions of the same image). */
const relative = (b, c) => ({ x: (b.x - c.x) / c.w, y: (b.y - c.y) / c.h, w: b.w / c.w, h: b.h / c.h });

/**
 * @returns {{ ids, statement, question, photoBox, work, marks }} or null when nothing to show.
 *   photoBox: crop of the question (fractions of the frame) or null
 *   work: { box, parts: { step1: {x,y,w,h} … } } (parts relative to the work crop) or null
 *   marks: board ops to run after the photos are on the board
 */
export function planNotebook(obs) {
  if (!obs?.id) return null;
  const statement = obs.requestedQuestion?.statement || obs.problem || null;
  const base = boardIdForObservation(obs.id);
  const ids = { section: `${base}s`, question: base, photo: `${base}p`, work: `${base}w` };
  const photoBox = obs.questionBox ? padBox(obs.questionBox) : null;

  let work = null;
  const steps = obs.steps || [];
  const stepBoxes = obs.stepBoxes || [];
  if (steps.length && stepBoxes.length === steps.length && stepBoxes.every(Boolean)) {
    const box = padBox(union([obs.workBox, ...stepBoxes]));
    const parts = {};
    stepBoxes.forEach((b, i) => { parts[`step${i + 1}`] = relative(b, box); });
    work = { box, parts };
  }
  if (!statement && !work) return null;

  const marks = [];
  if (work) {
    const mc = obs.mathCheck || {};
    const verdicts = mc.steps || [];
    if (mc.status === 'error_found' && mc.firstErrorStep) {
      verdicts.forEach((v, i) => { if (i + 1 < mc.firstErrorStep && v?.verdict === 'equivalent') marks.push({ op: 'tick', target: ids.work, part: `step${i + 1}`, color: 'green' }); });
      marks.push({ op: 'circle', target: ids.work, part: `step${mc.firstErrorStep}`, color: 'red' });
      marks.push({ op: 'note', target: ids.work, part: `step${mc.firstErrorStep}`, text: 'check this step', color: 'red' });
    } else if (mc.status === 'verified_correct') {
      steps.forEach((_, i) => marks.push({ op: 'tick', target: ids.work, part: `step${i + 1}`, color: 'green' }));
    } else if (obs.suspectedError?.step && parts(work)[`step${obs.suspectedError.step}`]) {
      // No exact check for this kind of problem: a soft marker only, never a verdict.
      marks.push({ op: 'highlight', target: ids.work, part: `step${obs.suspectedError.step}`, color: 'yellow' });
    }
  }
  return { ids, statement, question: statement ? (obs.problemLatex ? { tex: obs.problemLatex } : { text: statement }) : null, photoBox, work, marks };
}
const parts = (w) => w?.parts || {};

/** What the board shows, for Aria (server → /think). */
export function describeNotebook(obs) {
  const plan = planNotebook(obs);
  if (!plan) return null;
  const lines = [];
  if (plan.statement) lines.push(`On the lesson board: the question typed out as id "${plan.ids.question}"${plan.photoBox ? ` and a photo of it from the page (id "${plan.ids.photo}")` : ''}.`);
  if (plan.work) {
    const n = Object.keys(plan.work.parts).length;
    lines.push(`Also a photo of the student's handwritten working, id "${plan.ids.work}", with parts "step1"…"step${n}" (one per written line) — point at them with highlight/circle/note/tick, e.g. {"op":"circle","target":"${plan.ids.work}","part":"step2"}.`);
    const ticks = plan.marks.filter((m) => m.op === 'tick').map((m) => m.part.replace('step', ''));
    const circled = plan.marks.find((m) => m.op === 'circle');
    if (ticks.length) lines.push(`Already marked: ✓ on step${ticks.length > 1 ? 's' : ''} ${ticks.join(', ')}.`);
    if (circled) lines.push(`Already circled in red: ${circled.part} (the first mistake). Explain it, then write the corrected steps below as maths lines.`);
  }
  lines.push('Do not write the question again or clear the board; add your teaching below.');
  return lines.join('\n');
}
