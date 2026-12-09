// Adaptive practice (Phase 6.4). One LLM call writes 3 short practice problems for a target
// (a repeated mistake, the weakest skill, or the current lesson). Answers to linear equations and
// arithmetic are re-computed by the exact checker (services/math-check.js) — the model's answer is
// never trusted on its own. Aria then runs the round by voice + board (buildPracticeMessage).
import { extractJson } from '../vision/normalize.js';
import { normalizeExpr, parseEquation, parseLinear, solve } from '../math-check.js';
import { llmJson } from './llm.js';

const str = (v, max) => {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim().slice(0, max);
  return t || undefined;
};
const fmt = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1e4) / 1e4));

export const PRACTICE_SYSTEM_PROMPT = `You write short practice problems for a school student (Classes 1–12, any subject). Return JSON only.

Rules:
- Exactly 3 problems on the TARGET, easy → slightly harder, suited to the student's class. If a MISTAKE TO ADDRESS is given, design problems where that mistake would show.
- Each problem must be answerable in one or two lines, by voice or on paper. No multiple choice unless the subject needs it.
- "question": one or two plain sentences that can be read aloud (no LaTeX). "tex": the same problem in LaTeX for the board when it is maths/chemistry, else omit.
- "check": for a single linear equation in one variable give {"type":"equation","value":"3x + 4 = 19"} (plain ASCII, * for multiply, / for divide); for pure arithmetic give {"type":"expression","value":"3/4 + 1/8"}; otherwise null.
- "answer": the correct short answer. Work it out carefully. "hint": one sentence that helps without giving the answer.
- No personal information, no real people's names.

{"title":"","problems":[{"question":"","tex":"","check":null,"answer":"","hint":""}]}`;

export function buildPracticePrompt({ target, grade }) {
  return [
    `Student: Class ${grade || 8}.`,
    `TARGET: ${target.skill}${target.subject ? ` (${target.subject})` : ''}`,
    target.focus ? `MISTAKE TO ADDRESS: ${target.focus}` : null,
  ].filter(Boolean).join('\n');
}

/** Exact answer for a check, or null if the checker can't handle it. */
export function exactAnswer(check) {
  if (!check || typeof check.value !== 'string') return null;
  try {
    if (check.type === 'equation') {
      const eq = parseEquation(check.value);
      const s = solve(eq);
      return s.kind === 'unique' && eq.variable ? `${eq.variable} = ${fmt(s.value)}` : null;
    }
    if (check.type === 'expression') {
      const e = parseLinear(normalizeExpr(check.value));
      return e.variable ? null : fmt(e.b);
    }
  } catch { /* unsupported → model answer stands, marked unverified */ }
  return null;
}

/** LLM JSON → { title, problems:[{ question, tex?, answer, hint?, verified }] } (≤ 3, answers checked). */
export function normalizePractice(raw, target) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const problems = (Array.isArray(r.problems) ? r.problems : []).map((p) => {
    const question = str(p?.question, 300);
    if (!question) return null;
    const exact = exactAnswer(p?.check);
    const answer = exact || str(String(p?.answer ?? ''), 120);
    if (!answer) return null;
    return { question, tex: str(p?.tex, 200), answer, hint: str(p?.hint, 200), verified: Boolean(exact) };
  }).filter(Boolean).slice(0, 3);
  return { title: str(r.title, 80) || `Practice: ${target.skill}`, problems };
}

/** The context message that tells Aria to run the round (answers are private). */
export function buildPracticeMessage(set, target) {
  const lines = [
    '[SYSTEM — practice round the student asked for with the Practice button; not spoken by the student]',
    `Run a short practice round: "${set.title}". Target: ${target.skill}${target.focus ? `. Mistake to watch for: ${target.focus}` : ''}.`,
    'Problems (PRIVATE answers: never say or write an answer before the student has tried):',
  ];
  set.problems.forEach((p, i) => {
    lines.push(`${i + 1}. ${p.question}${p.tex ? ` | board tex: ${p.tex}` : ''} | answer: ${p.answer}${p.verified ? ' (exactly verified)' : ''}${p.hint ? ` | hint: ${p.hint}` : ''}`);
  });
  lines.push('How to run it: say one short encouraging sentence, start a board section "Practice", put problem 1 on the board as a question (ids pr1, pr2, pr3), then stop and let the student answer (by voice or by showing their notebook). One problem at a time. Correct → tick it, praise briefly, next problem. Wrong → one hint, let them try again; still wrong → show the worked solution step by step. After the last problem, say their score (e.g. "two out of three") and one thing to remember.');
  return lines.join('\n');
}

let llm = (req) => llmJson({ ...req, temperature: 0.5, label: 'Practice provider' });
/** Tests: replace the LLM call. */
export function setPracticeLlm(fn) { llm = fn || ((req) => llmJson({ ...req, temperature: 0.5, label: 'Practice provider' })); }

/** Generate a checked practice set. Throws { status } when no model is available or it fails. */
export async function generatePractice({ target, grade }) {
  const text = await llm({ system: PRACTICE_SYSTEM_PROMPT, user: buildPracticePrompt({ target, grade }) });
  if (text === null) throw Object.assign(new Error('Practice needs OPENAI_API_KEY or GEMINI_API_KEY'), { status: 503 });
  const set = normalizePractice(extractJson(text), target);
  if (!set.problems.length) throw Object.assign(new Error('Could not create practice problems this time'), { status: 502 });
  return set;
}
