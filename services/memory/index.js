// Learning memory facade (Phase 6). Opens the store lazily, links agent sessions to learning
// sessions, and records what happened. If memory is off or node:sqlite is missing, every call
// is a harmless no-op — teaching never depends on it.
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { openStore, sqliteAvailable } from './store.js';
import { sanitizeEvents, checkEvent, isStudentId } from './events.js';
import { summarizeSession } from './summarize.js';
import { describeMemory, greetingFor } from './learning.js';

const LATE_EVENTS_MS = 2 * 60 * 1000; // the browser's last flush may arrive just after "stop"
const SUMMARY_FALLBACK_MS = 30 * 1000;

let store = null;
let tried = false;
const byAgent = new Map(); // agentId → { sessionId, checked: Set<observationId> }
const summarizing = new Map(); // sessionId → Promise

export function getStore() {
  if (store || tried) return store;
  tried = true;
  if (!config.memory.enabled) return null;
  if (!sqliteAvailable()) { console.warn('[memory] off: node:sqlite needs Node 22.13 or newer'); return null; }
  try {
    store = openStore(config.memory.file);
    const closed = store.closeStale();
    if (closed) console.log(`[memory] closed ${closed} unfinished session(s)`);
  } catch (err) {
    console.error('[memory] could not open the store:', err.message);
    store = null;
  }
  return store;
}

export const memoryReady = () => Boolean(getStore());

/** Tests: use a given store (e.g. ':memory:'). */
export function useStore(s) { store = s; tried = true; byAgent.clear(); summarizing.clear(); }

const httpError = (status, message) => Object.assign(new Error(message), { status });

/** Agent started → open a learning session. Returns the session id, or null when memory is off. */
export function beginSession({ agentId, studentId, grade }) {
  const s = getStore();
  if (!s || !isStudentId(studentId)) return null;
  try {
    const sessionId = randomUUID();
    s.startSession({ id: sessionId, studentId: studentId.toLowerCase(), grade: grade ?? null });
    if (agentId) byAgent.set(agentId, { sessionId, checked: new Set() });
    return sessionId;
  } catch (err) {
    console.error('[memory] begin session failed:', err.message);
    return null;
  }
}

export function finishSession(agentId, reason = 'stopped') {
  const link = byAgent.get(agentId);
  if (!link) return false;
  byAgent.delete(agentId);
  // Safety net: if the browser never sends /end (tab closed, crash), summarise from the events alone.
  setTimeout(() => summarize(link.sessionId), SUMMARY_FALLBACK_MS).unref?.();
  try { return getStore()?.endSession(link.sessionId, reason) ?? false; } catch { return false; }
}

export function finishAll(reason = 'server_stopped') {
  let n = 0;
  for (const agentId of [...byAgent.keys()]) if (finishSession(agentId, reason)) n++;
  return n;
}

/** A notebook observation delivered to Aria → one 'check' event (once per observation). */
export function recordCheck(agentId, obs) {
  const link = byAgent.get(agentId);
  const s = getStore();
  if (!link || !s || !obs) return false;
  const key = obs.id || JSON.stringify(obs.steps || []);
  if (link.checked.has(key)) return false;
  link.checked.add(key);
  try { s.addEvents(link.sessionId, [checkEvent(obs)]); return true; } catch { return false; }
}

/** Events from the browser. Throws { status } on a bad request. */
export function recordClientEvents({ studentId, sessionId, events }, now = Date.now()) {
  const s = getStore();
  if (!s) throw httpError(503, 'Learning memory is off');
  if (!isStudentId(studentId) || typeof sessionId !== 'string') throw httpError(400, 'student_id and session_id are required');
  const session = s.getSession(sessionId);
  if (!session || session.studentId !== studentId.toLowerCase()) throw httpError(404, 'Session not found');
  if (session.endedAt && now - session.endedAt > LATE_EVENTS_MS) throw httpError(409, 'Session has ended');
  return s.addEvents(sessionId, sanitizeEvents(events, now));
}

export function listStudentSessions(studentId, limit) {
  const s = getStore();
  if (!s) throw httpError(503, 'Learning memory is off');
  if (!isStudentId(studentId)) throw httpError(400, 'student_id is required');
  return s.listSessions(studentId.toLowerCase(), limit);
}

export function sessionDetail(studentId, sessionId) {
  const s = getStore();
  if (!s) throw httpError(503, 'Learning memory is off');
  if (!isStudentId(studentId)) throw httpError(400, 'student_id is required');
  const session = s.getSession(String(sessionId || ''));
  if (!session || session.studentId !== studentId.toLowerCase()) throw httpError(404, 'Session not found');
  return { ...session, summary: s.getSummary(session.id), events: s.sessionEvents(session.id) };
}

export function forgetStudent(studentId) {
  const s = getStore();
  if (!s) throw httpError(503, 'Learning memory is off');
  if (!isStudentId(studentId)) throw httpError(400, 'student_id is required');
  for (const [agentId, link] of byAgent) {
    if (s.getSession(link.sessionId)?.studentId === studentId.toLowerCase()) byAgent.delete(agentId);
  }
  return s.deleteStudent(studentId.toLowerCase());
}

/**
 * What Aria should know at the start of a session: { memory (prompt block), greeting } or null
 * for a new student / memory off. Never throws — a memory problem must not stop a lesson.
 */
export function memoryForSession(studentId, name = 'Aria') {
  const s = getStore();
  if (!s || !isStudentId(studentId)) return null;
  try {
    const profile = s.profile(studentId.toLowerCase());
    if (!profile) return null;
    return { memory: describeMemory(profile), greeting: greetingFor(profile, name), profile };
  } catch (err) {
    console.error('[memory] profile failed:', err.message);
    return null;
  }
}

/**
 * Session over (browser): last events + the transcript. Events are stored; the transcript is
 * only passed to the summariser and then dropped (D37). Summarising runs in the background.
 */
export function endFromClient({ studentId, sessionId, events, transcript }, now = Date.now()) {
  const accepted = recordClientEvents({ studentId, sessionId, events: events || [] }, now);
  const p = summarize(sessionId, transcript);
  return { accepted, summarizing: Boolean(p) };
}

/** Start (or join) the summary for a session. Returns the promise, or null if already done. */
export function summarize(sessionId, transcript = []) {
  const s = getStore();
  if (!s || s.hasSummary(sessionId)) return null;
  if (summarizing.has(sessionId)) return summarizing.get(sessionId);
  const p = summarizeSession(s, sessionId, transcript)
    .then((r) => { if (r.status === 'saved') console.log(`[memory] session summarised (${r.source})`); return r; })
    .catch((err) => { console.error('[memory] summary failed:', err.message); return { status: 'failed' }; })
    .finally(() => summarizing.delete(sessionId));
  summarizing.set(sessionId, p);
  return p;
}

export function studentProfile(studentId) {
  const s = getStore();
  if (!s) throw httpError(503, 'Learning memory is off');
  if (!isStudentId(studentId)) throw httpError(400, 'student_id is required');
  const profile = s.profile(studentId.toLowerCase());
  return { profile, memory: profile ? describeMemory(profile) : '' };
}

export function studentOverview(studentId) {
  const s = getStore();
  if (!s) throw httpError(503, 'Learning memory is off');
  if (!isStudentId(studentId)) throw httpError(400, 'student_id is required');
  return s.overview(studentId.toLowerCase());
}

/** Practice (6.4): the student's profile + the live session's class, for choosing a target. */
export function practiceContext(studentId, agentId) {
  const s = getStore();
  const sid = isStudentId(studentId) ? studentId.toLowerCase() : null;
  const link = byAgent.get(agentId);
  let profile = null;
  let grade = null;
  try {
    if (s && sid) profile = s.profile(sid);
    if (s && link) grade = s.getSession(link.sessionId)?.grade ?? null;
  } catch { /* memory problems never block practice */ }
  return { profile, grade };
}

/** A practice round started → one 'practice' event (target only; answers are not stored). */
export function recordPractice(agentId, { target, count }) {
  const link = byAgent.get(agentId);
  const s = getStore();
  if (!link || !s) return false;
  try {
    s.addEvents(link.sessionId, [{ ts: Date.now(), kind: 'practice', data: { kind: target.kind, skill: target.skill, focus: target.focus, count } }]);
    return true;
  } catch { return false; }
}
