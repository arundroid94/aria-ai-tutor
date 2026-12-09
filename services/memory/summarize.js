// End-of-session summary (Phase 6.2). One LLM call turns the session's events + transcript into a
// structured summary (skills, misconceptions, next steps). The transcript is used here in memory
// only and is never stored (D37). Without an LLM key — or if the call fails — a basic summary is
// built from the recorded events so the student is still remembered.
import { llmJson } from './llm.js';
import { extractJson } from '../vision/normalize.js';
import { OUTCOMES } from './learning.js';

const MAX_TURNS = 60;
const MAX_TURN_CHARS = 600;
const MAX_TRANSCRIPT_CHARS = 20000;

const str = (v, max) => {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim().slice(0, max);
  return t || undefined;
};
const strList = (v, n, max) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);

/** Browser transcript → [{ role, text }] (teacher/student only, no injected camera context, capped). */
export function sanitizeTranscript(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const t of list.slice(-MAX_TURNS)) {
    if (!t || !['teacher', 'student'].includes(t.role)) continue;
    const text = str(t.text, MAX_TURN_CHARS);
    if (!text || /^\[(?:NOTEBOOK OBSERVATION|SYSTEM)/i.test(text)) continue;
    out.push({ role: t.role, text });
  }
  let total = 0;
  const kept = [];
  for (let i = out.length - 1; i >= 0; i--) { // keep the most recent turns within the budget
    total += out[i].text.length;
    if (total > MAX_TRANSCRIPT_CHARS) break;
    kept.unshift(out[i]);
  }
  return kept;
}

export const SUMMARY_SYSTEM_PROMPT = `You are the learning-records module of an AI tutoring app for Class 1–12 students. You read one finished lesson (what the teacher wrote on the board, results of checking the student's notebook, and the conversation) and write a short, accurate learning record as JSON.

Rules:
- Use only evidence from this lesson. Never invent skills, mistakes or progress that did not happen. If little happened, return short or empty lists.
- Judge the STUDENT, not the teacher: what did the student answer, get right, get wrong, ask about or struggle with? A worked example the teacher solved alone is "progressing" at most unless the student showed they can do it.
- Never include personal information (names, age, school, family, location, contact details) — even if mentioned.
- Skills are specific and reusable across lessons, e.g. "Solving two-step linear equations", "Balancing chemical equations", "Identifying the subject of a sentence". If one of the KNOWN SKILLS is the same skill, use its exact name.
- A misconception is a specific wrong idea or repeated error pattern shown by the student (e.g. "Subtracts the coefficient instead of dividing by it"), not a topic. If it is the same as a KNOWN OPEN MISCONCEPTION, set same_as to its id. List in resolved_misconceptions the ids of known misconceptions the student clearly got right this time.
- preferences.mode: "worked" if the student asked the teacher to explain/solve/show full solutions, "guided" if they preferred to try steps themselves, otherwise null. preferences.language: "hinglish" if the student spoke Hindi/Hinglish, "english" if only English, otherwise null.
- summary: 1–2 friendly sentences addressed to the student ("You …"), plain words, no LaTeX.

Return exactly this JSON:
{"summary":"","topics":[{"subject":"","topic":""}],"skills":[{"skill":"","subject":"","outcome":"mastered|progressing|struggling","evidence":""}],"misconceptions":[{"skill":"","description":"","evidence":"","same_as":null}],"resolved_misconceptions":[],"strengths":[],"next_steps":[],"preferences":{"mode":null,"language":null}}`;

function describeEvents(events) {
  const lines = [];
  for (const e of events) {
    const d = e.data || {};
    if (e.kind === 'topic') lines.push(`TOPIC ${[d.subject, d.title].filter(Boolean).join(': ')}`);
    else if (e.kind === 'question') lines.push(`QUESTION ${d.tex || d.text}`);
    else if (e.kind === 'step') lines.push(`STEP ${d.tex}${d.note ? `  (${d.note})` : ''}`);
    else if (e.kind === 'answer') lines.push(`ANSWER (boxed) ${d.tex}`);
    else if (e.kind === 'practice') lines.push(`PRACTICE ROUND (${d.count} problems) on ${d.skill}${d.focus ? ` — targeting the mistake: ${d.focus}` : ''} — judge the student's answers from the conversation`);
    else if (e.kind === 'check') {
      lines.push(`NOTEBOOK CHECK ${d.status}${d.firstErrorStep ? ` — first wrong step ${d.firstErrorStep}` : ''}${d.problem ? ` — problem: ${d.problem}` : ''}`);
      if (d.steps?.length) lines.push(`  student wrote: ${d.steps.join(' | ')}`);
      if (d.cause) lines.push(`  likely cause: ${d.cause}`);
    }
  }
  return lines.slice(-120).join('\n');
}

export function buildSummaryPrompt({ grade, events, transcript, known = {} }) {
  const skills = (known.skills || []).slice(0, 30).map((s) => `- ${s.label} (${s.subject || 'general'})`).join('\n');
  const mis = (known.misconceptions || []).slice(0, 10).map((m) => `- id ${m.id}: ${m.description}`).join('\n');
  return [
    `Student: Class ${grade || 'unknown'}.`,
    `KNOWN SKILLS:\n${skills || '(none yet)'}`,
    `KNOWN OPEN MISCONCEPTIONS:\n${mis || '(none)'}`,
    `BOARD AND NOTEBOOK (in order):\n${describeEvents(events) || '(nothing recorded)'}`,
    `CONVERSATION:\n${transcript.map((t) => `${t.role === 'teacher' ? 'Teacher' : 'Student'}: ${t.text}`).join('\n') || '(no transcript)'}`,
  ].join('\n\n');
}

/** LLM JSON → validated summary. Unknown misconception ids are dropped. */
export function normalizeSummary(raw, known = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const ids = new Set((known.misconceptions || []).map((m) => m.id));
  const asId = (v) => (Number.isInteger(Number(v)) && ids.has(Number(v)) ? Number(v) : undefined);
  const topics = (Array.isArray(r.topics) ? r.topics : []).map((t) => ({ subject: str(t?.subject, 40), topic: str(t?.topic, 100) }))
    .filter((t) => t.subject || t.topic).slice(0, 6);
  const skills = (Array.isArray(r.skills) ? r.skills : []).map((s) => ({
    skill: str(s?.skill, 100), subject: str(s?.subject, 40), outcome: String(s?.outcome || '').toLowerCase(), evidence: str(s?.evidence, 200),
  })).filter((s) => s.skill && OUTCOMES[s.outcome] !== undefined).slice(0, 8);
  const misconceptions = (Array.isArray(r.misconceptions) ? r.misconceptions : []).map((m) => ({
    skill: str(m?.skill, 100), description: str(m?.description, 200), evidence: str(m?.evidence, 200), sameAs: asId(m?.same_as ?? m?.sameAs),
  })).filter((m) => m.description).slice(0, 5);
  const resolved = (Array.isArray(r.resolved_misconceptions) ? r.resolved_misconceptions : []).map(asId).filter((x) => x !== undefined)
    .filter((id) => !misconceptions.some((m) => m.sameAs === id));
  const p = r.preferences || {};
  return {
    summary: str(r.summary, 400) || (topics.length ? `You worked on ${topics.map((t) => t.topic || t.subject).join(', ')}.` : 'Short session.'),
    topics,
    skills,
    misconceptions,
    resolved: [...new Set(resolved)],
    strengths: strList(r.strengths, 4, 140),
    nextSteps: strList(r.next_steps ?? r.nextSteps, 3, 160),
    preferences: { mode: ['worked', 'guided'].includes(p.mode) ? p.mode : null, language: ['english', 'hinglish'].includes(p.language) ? p.language : null },
  };
}

/** No LLM: remember the topics and the notebook-check results. */
export function basicSummary(events) {
  const topics = [];
  for (const e of events) {
    if (e.kind !== 'topic') continue;
    const t = { subject: e.data.subject, topic: e.data.title };
    if (!topics.some((x) => x.subject === t.subject && x.topic === t.topic)) topics.push(t);
  }
  const checks = events.filter((e) => e.kind === 'check');
  const wrong = checks.filter((e) => e.data.status === 'error_found').length;
  const right = checks.filter((e) => e.data.status === 'verified_correct').length;
  const parts = [];
  if (topics.length) parts.push(`You worked on ${topics.slice(0, 3).map((t) => t.topic || t.subject).join(', ')}.`);
  if (checks.length) parts.push(`${right} of ${checks.length} notebook check${checks.length > 1 ? 's were' : ' was'} fully correct.`);
  if (wrong) parts.push('Some steps needed fixing.');
  return { summary: parts.join(' ') || 'Short session.', topics: topics.slice(0, 6), skills: [], misconceptions: [], resolved: [], strengths: [], nextSteps: [], preferences: { mode: null, language: null } };
}

const defaultLlm = (req) => llmJson({ ...req, label: 'Summary provider' });

let llm = defaultLlm;
/** Tests: replace the LLM call. */
export function setSummaryLlm(fn) { llm = fn || defaultLlm; }

/**
 * Summarise a finished session into the store. Returns { status: 'saved'|'exists'|'empty', source }.
 * Content threshold: at least one recorded event or two student turns.
 */
export async function summarizeSession(store, sessionId, transcriptIn = []) {
  if (store.hasSummary(sessionId)) return { status: 'exists' };
  const session = store.getSession(sessionId);
  if (!session) return { status: 'missing' };
  const events = store.sessionEvents(sessionId);
  const transcript = sanitizeTranscript(transcriptIn);
  if (!events.length && transcript.filter((t) => t.role === 'student').length < 2) return { status: 'empty' };

  const profile = store.profile(session.studentId) || {};
  const known = { skills: profile.skills || [], misconceptions: profile.misconceptions || [] };
  let summary = null;
  let source = 'llm';
  try {
    const text = await llm({ system: SUMMARY_SYSTEM_PROMPT, user: buildSummaryPrompt({ grade: session.grade, events, transcript, known }) });
    if (text) summary = normalizeSummary(extractJson(text), known);
  } catch (err) {
    console.warn('[memory] summary LLM failed, using a basic summary:', err.message);
  }
  if (!summary) { summary = basicSummary(events); source = 'basic'; }
  const saved = store.applySummary(sessionId, summary, { source });
  return { status: saved ? 'saved' : 'exists', source };
}
