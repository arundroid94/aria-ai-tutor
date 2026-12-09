// Learning-session context (in-memory, Phase 3). Keeps the latest visual observations per
// agent session and turns them into concise context messages for Aria. Pure helpers are tested.

const MAX_OBSERVATIONS = 8;
const sessions = new Map(); // agentId → { channel, observations: [], problem, createdAt }

export function openContext(agentId, channel) {
  sessions.set(agentId, { channel, observations: [], problem: null, createdAt: Date.now() });
}
export function closeContext(agentId) { sessions.delete(agentId); }
export const getContext = (agentId) => sessions.get(agentId) || null;

export function addObservation(agentId, obs) {
  const ctx = sessions.get(agentId);
  if (!ctx) return null;
  ctx.observations.unshift(obs);
  ctx.observations.length = Math.min(ctx.observations.length, MAX_OBSERVATIONS);
  const problem = obs.requestedQuestion?.statement || obs.problem;
  if (problem) ctx.problem = problem;
  return ctx;
}

/** Drop anything that is (or contains) our own injected context — prevents feedback loops. */
export function cleanQuestion(q) {
  if (typeof q !== 'string') return undefined;
  if (/\[(?:NOTEBOOK OBSERVATION|SYSTEM)/i.test(q)) return undefined;
  const t = q.trim().slice(0, 300);
  return t || undefined;
}

const workKey = (obs) => JSON.stringify([obs.requestedQuestion?.statement || obs.problem || '', obs.steps]);

/**
 * Record a delivery and return how many times in a row the student has been given feedback
 * on exactly the same written work (0 = new work). Used to avoid repeating the same hint.
 */
export function noteDelivery(agentId, obs) {
  const ctx = sessions.get(agentId);
  if (!ctx) return 0;
  const key = workKey(obs);
  if (ctx.lastDelivered?.key === key) ctx.lastDelivered.repeats += 1;
  else ctx.lastDelivered = { key, repeats: 0 };
  return ctx.lastDelivered.repeats;
}

export const findObservation =(agentId, id) => sessions.get(agentId)?.observations.find((o) => o.id === id) || null;

import { describeNotebook } from '../public/js/board/notebook.js';

const LOW_CONFIDENCE = 0.45;

/**
 * Build the context message injected into the conversation (/think). Written for the LLM,
 * kept short (token efficiency). The correct final answer is included only as a private
 * reference so Aria can verify — the prompt forbids revealing it.
 */
const FULL_RE = /\b(?:explain|solve|complete|full(?:y)?|whole|step by step|teach|show me|how to|i don'?t know|help me)\b/i;
const wantsFull = (q) => FULL_RE.test(String(q || ''));

export function buildObservationMessage(obs, { question, source, repeats = 0 } = {}) {
  const head = '[NOTEBOOK OBSERVATION — from the document camera, not spoken by the student]';
  question = cleanQuestion(question);
  const asked = question ? `The student asked: "${question.slice(0, 200)}"` : source === 'button'
    ? 'The student pressed "Show Aria my notebook".' : null;

  // Same written work as the last feedback: don't repeat — escalate gently instead.
  if (repeats > 0 && obs.readable && obs.confidence >= LOW_CONFIDENCE) {
    return [head, asked,
      `The page has NOT changed since your last feedback (same steps; asked ${repeats + 1} times).`,
      obs.mathCheck?.status === 'error_found' ? `The mistake is still at step ${obs.mathCheck.firstErrorStep}.` : null,
      'Do not repeat your previous hint or re-describe the page. The student may be stuck: give a smaller, more concrete next hint, or ask what part is confusing. Still do not give the answer.',
    ].filter(Boolean).join('\n');
  }

  if (!obs.readable || obs.confidence < LOW_CONFIDENCE) {
    return [head, asked,
      `The image is not clear enough to read${obs.unclear ? ` (${obs.unclear})` : ''}.`,
      'Do not guess what is written. Briefly ask the student to hold the page flat and fully under the camera, then ask again.',
    ].filter(Boolean).join('\n');
  }
  if (obs.pageType === 'blank') {
    return [head, asked, 'The page under the camera is blank or has no maths on it.',
      'Ask the student to place their notebook or textbook under the camera.'].filter(Boolean).join('\n');
  }

  const lines = [head];
  if (asked) lines.push(asked);
  lines.push(`Page: ${obs.pageType}. ${obs.summary}`.trim());
  if (obs.requestedQuestion) {
    lines.push(`Requested textbook question ${obs.requestedQuestion.number ?? ''}: ${obs.requestedQuestion.statement}`.replace(/\s+:/, ':'));
  } else if (obs.problem) {
    lines.push(`Problem: ${obs.problem}`);
  }
  const onBoard = describeNotebook(obs);
  if (onBoard) lines.push(onBoard);
  if (wantsFull(question)) {
    lines.push('The student asked you to explain/solve it: teach it as a WORKED EXAMPLE — every step on the board as its own maths line with a short spoken explanation, then the final answer boxed. Work carefully; never invent values that are not on the page or derived step by step.');
  }

  const mc = obs.mathCheck || {};
  if (obs.steps.length) {
    lines.push("Student's written steps:");
    obs.steps.forEach((s, i) => {
      const r = mc.steps?.[i];
      let mark = '';
      if (r?.verdict === 'equivalent') mark = ' — correct';
      else if (r?.verdict === 'not_equivalent') mark = i + 1 === mc.firstErrorStep ? ' — FIRST MISTAKE' : r.followsPrevious ? ' — follows from the earlier mistake' : ' — incorrect';
      lines.push(`  ${i + 1}. ${s}${mark}`);
    });
  }

  switch (mc.status) {
    case 'error_found':
      lines.push(`Exact algebra check: the first mistake is step ${mc.firstErrorStep}.${obs.suspectedError?.description ? ` Likely cause: ${obs.suspectedError.description}` : ''}`);
      lines.push(`Private reference (never say it): ${mc.variable} = ${mc.solution}.`);
      lines.push('Respond as Aria: briefly say what you see, point to that step, and give ONE guiding question. Do not reveal the answer or the corrected step.');
      break;
    case 'verified_correct':
      lines.push('Exact algebra check: every step is correct.');
      lines.push('Respond as Aria: praise the specific reasoning briefly and ask them to verify by substituting back.');
      break;
    case 'unsupported':
      lines.push('An exact check is not available for this kind of problem. Be careful: if you are not sure a step is right, say so.');
      if (obs.suspectedError) lines.push(`Perception module suspects step ${obs.suspectedError.step}: ${obs.suspectedError.description || ''}`.trim());
      lines.push('Respond as Aria with one guiding hint.');
      break;
    default: // no_work
      lines.push(obs.requestedQuestion || obs.problem
        ? (wantsFull(question) ? 'The student has not written any working yet.' : 'The student has not written any working yet. Help them start: show the method, then ask what the first step could be.')
        : 'Respond as Aria based on what is on the page.');
  }
  if (obs.unclear) lines.push(`Partly unclear: ${obs.unclear}`);
  return lines.join('\n');
}

export function buildLookFailedMessage(question) {
  return [
    '[NOTEBOOK OBSERVATION — system notice, not spoken by the student]',
    question ? `The student asked: "${String(cleanQuestion(question) || '').slice(0, 200)}"` : null,
    'The camera image could not be read this time (technical problem).',
    'Briefly apologise, and ask the student to read the step aloud or press the eye button to try again. Do not guess what is written.',
  ].filter(Boolean).join('\n');
}

export function buildCameraOffMessage(question) {
  return [
    '[NOTEBOOK OBSERVATION — system notice, not spoken by the student]',
    question ? `The student asked: "${String(question).slice(0, 200)}"` : null,
    'The document camera is off, so you cannot see the page.',
    'Briefly ask the student to press "Start camera" and place their notebook under it.',
  ].filter(Boolean).join('\n');
}
