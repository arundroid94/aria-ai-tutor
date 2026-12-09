// Validate/coerce raw model JSON into a stable observation shape, then attach the
// deterministic math check. Pure — unit tested.
import { checkSteps } from '../math-check.js';

const PAGE_TYPES = ['notebook', 'textbook', 'mixed', 'blank', 'other'];
const str = (v, max = 400) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const clamp01 = (n) => (Number.isFinite(Number(n)) ? Math.min(1, Math.max(0, Number(n))) : 0);

/** Extract the first JSON object from a model reply (tolerates code fences / stray text). */
export function extractJson(text) {
  if (text && typeof text === 'object') return text;
  const s = String(text ?? '');
  try { return JSON.parse(s); } catch { /* fall through */ }
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(s.slice(start, end + 1)); } catch { /* fall through */ }
  }
  throw new Error('Vision model did not return valid JSON');
}

/**
 * A location box as fractions of the image: {x, y, w, h} (also accepts [x, y, w, h] and the
 * 0–1000 scale some models use). Clamped to the image; tiny boxes are dropped.
 */
export function normBox(b) {
  if (!b) return null;
  let v = Array.isArray(b) ? b.map(Number) : [b.x, b.y, b.w ?? b.width, b.h ?? b.height].map(Number);
  if (v.length !== 4 || !v.every(Number.isFinite)) return null;
  if (v.some((n) => n > 1.5)) v = v.map((n) => n / 1000);
  let [x, y, w, h] = v;
  x = Math.min(1, Math.max(0, x)); y = Math.min(1, Math.max(0, y));
  w = Math.min(1 - x, Math.max(0, w)); h = Math.min(1 - y, Math.max(0, h));
  if (w < 0.02 || h < 0.01) return null;
  const r = (n) => Math.round(n * 1000) / 1000;
  return { x: r(x), y: r(y), w: r(w), h: r(h) };
}

export function normalizeObservation(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const steps = Array.isArray(o.student_steps) ? o.student_steps.map((s) => str(s, 200)).filter(Boolean).slice(0, 20) : [];
  const questions = Array.isArray(o.textbook_questions)
    ? o.textbook_questions
      .map((q) => ({ number: str(q?.number, 12), statement: str(q?.statement, 300) }))
      .filter((q) => q.statement)
      .slice(0, 12)
    : [];
  const rq = o.requested_question && str(o.requested_question.statement, 300)
    ? { number: str(o.requested_question.number, 12), statement: str(o.requested_question.statement, 300) }
    : null;
  const se = o.suspected_error && Number.isInteger(Number(o.suspected_error.step))
    ? { step: Number(o.suspected_error.step), description: str(o.suspected_error.description, 300) }
    : null;

  return {
    readable: o.readable !== false,
    confidence: clamp01(o.confidence),
    pageType: PAGE_TYPES.includes(o.page_type) ? o.page_type : 'other',
    problem: str(o.problem, 200),
    problemLatex: str(o.problem_latex, 400),
    steps,
    finalAnswer: str(o.final_answer, 100),
    requestedQuestion: rq,
    textbookQuestions: questions,
    suspectedError: se,
    summary: str(o.summary, 300) || '',
    unclear: str(o.unclear, 300),
    questionBox: normBox(o.question_box),
    workBox: normBox(o.work_box),
    // One box per step (null where the model gave none) — only kept if the counts line up.
    stepBoxes: Array.isArray(o.step_boxes) && o.step_boxes.length === steps.length ? o.step_boxes.map(normBox) : [],
  };
}

/**
 * Attach the deterministic verdict. The math check wins over the model's suspicion.
 * mathCheck.status: 'verified_correct' | 'error_found' | 'unsupported' | 'no_work'
 */
export function withMathCheck(obs) {
  const problem = obs.requestedQuestion?.statement || obs.problem;
  if (!obs.steps.length) {
    return { ...obs, mathCheck: { status: 'no_work', problem } };
  }
  const result = checkSteps(problem, obs.steps);
  if (!result.supported) return { ...obs, mathCheck: { status: 'unsupported', problem } };
  const status = result.firstErrorIndex === null ? 'verified_correct' : 'error_found';
  return {
    ...obs,
    mathCheck: {
      status,
      problem,
      solution: result.solution, // for the teacher only — never read out
      variable: result.variable,
      firstErrorStep: result.firstErrorIndex === null ? null : result.firstErrorIndex + 1, // 1-based
      steps: result.steps,
    },
  };
}
