// Learning memory routes (Phase 6). The student is an anonymous browser id (UUID); every read or
// write must name it, and a session is only reachable through the student that owns it.
//   POST /api/memory/events    { student_id, session_id, events[] } — board facts from the browser
//   GET  /api/memory/sessions?student_id=                            — recent sessions (counts, topics)
//   GET  /api/memory/session?student_id=&session_id=                 — one session with its events
//   POST /api/memory/end       { student_id, session_id, events[], transcript[] } — session over → summary
//                              (the transcript is summarised in memory and never stored)
//   GET  /api/memory/profile?student_id=                             — learning profile + what Aria is told
//   GET  /api/memory/overview?student_id=                            — Progress panel (profile, resolved, history)
//   POST /api/memory/practice  { student_id, agent_id, mode: weak|lesson, topic?, subject? } — 3 checked
//                              problems → Aria runs the round in the live session (answers stay server-side)
//   POST /api/memory/forget    { student_id }                        — delete everything for this student
import { sendJson, readJson } from '../services/http.js';
import { thinkAgent, hasAgent } from '../services/agora.js';
import { generatePractice, buildPracticeMessage } from '../services/memory/practice.js';
import { weakTarget, lessonTarget } from '../public/js/memory/practice-target.js';
import { recordClientEvents, listStudentSessions, sessionDetail, forgetStudent, endFromClient, studentProfile, studentOverview, practiceContext, recordPractice } from '../services/memory/index.js';

const run = (res, fn) => {
  try { sendJson(res, 200, fn()); } catch (err) {
    if (!err.status) console.error('[memory] request failed:', err.message);
    sendJson(res, err.status || 500, { error: err.status ? err.message : 'Learning memory error' });
  }
};
const query = (req) => new URL(req.url, 'http://local').searchParams;
const AGENT_ID_RE = /^[A-Za-z0-9_\-:.]{4,128}$/;

export const memoryRoutes = {
  'POST /api/memory/events': async (req, res) => {
    let body;
    try { body = await readJson(req, 64 * 1024); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
    run(res, () => ({ accepted: recordClientEvents({ studentId: body.student_id, sessionId: body.session_id, events: body.events }) }));
  },

  'POST /api/memory/end': async (req, res) => {
    let body;
    try { body = await readJson(req, 64 * 1024); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
    run(res, () => endFromClient({ studentId: body.student_id, sessionId: body.session_id, events: body.events, transcript: body.transcript }));
  },

  'GET /api/memory/profile': (req, res) => {
    run(res, () => studentProfile(query(req).get('student_id')));
  },

  'POST /api/memory/practice': async (req, res) => {
    let body;
    try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
    const agentId = String(body.agent_id ?? '');
    if (!AGENT_ID_RE.test(agentId) || !hasAgent(agentId)) return sendJson(res, 409, { error: 'Start a session with Aria to practise' });
    const { profile, grade } = practiceContext(body.student_id, agentId);
    const lesson = lessonTarget(body.topic, body.subject);
    const weak = weakTarget(profile);
    const target = body.mode === 'lesson' ? lesson || weak : weak || lesson;
    if (!target) return sendJson(res, 400, { error: 'Learn something with Aria first, then practise it' });
    try {
      const set = await generatePractice({ target, grade });
      await thinkAgent(agentId, buildPracticeMessage(set, target));
      recordPractice(agentId, { target, count: set.problems.length });
      sendJson(res, 200, { title: set.title, target: { kind: target.kind, skill: target.skill }, count: set.problems.length });
    } catch (err) {
      const status = err.status || err.statusCode;
      if (!status) console.error('[memory] practice failed:', err.message);
      sendJson(res, status >= 400 && status < 600 ? status : 502, { error: status ? err.message : 'Could not start practice' });
    }
  },

  'GET /api/memory/overview': (req, res) => {
    run(res, () => studentOverview(query(req).get('student_id')));
  },

  'GET /api/memory/sessions': (req, res) => {
    const q = query(req);
    const limit = Math.min(50, Math.max(1, Number(q.get('limit')) || 20));
    run(res, () => ({ sessions: listStudentSessions(q.get('student_id'), limit) }));
  },

  'GET /api/memory/session': (req, res) => {
    const q = query(req);
    run(res, () => ({ session: sessionDetail(q.get('student_id'), q.get('session_id')) }));
  },

  'POST /api/memory/forget': async (req, res) => {
    let body;
    try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
    run(res, () => forgetStudent(body.student_id));
  },
};
