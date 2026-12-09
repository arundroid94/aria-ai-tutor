// Human-tutor handoff routes.
//   POST /api/handover/start   { agent_id, student_id? } — call the tutor (after the student agreed)
//   POST /api/handover/cancel  { id, agent_id }         — the student cancelled: hang up, stop the coordinator
//   GET  /api/handover/status?id=&agent_id=             — progress and outcome for the waiting pop-up
import { sendJson, readJson } from '../services/http.js';
import { startHandover, getHandover, cancelHandover } from '../services/handover.js';

const AGENT_ID_RE = /^[A-Za-z0-9_\-:.]{4,128}$/;
const ID_RE = /^[0-9a-f-]{36}$/i;

const fail = (res, err) => {
  if (!err.status) console.error('[handover] request failed:', err?.message || err);
  sendJson(res, err.status || 500, { error: err.status ? err.message : 'Handoff error' });
};

export const handoverRoutes = {
  'POST /api/handover/start': async (req, res) => {
    let body;
    try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
    if (!AGENT_ID_RE.test(String(body.agent_id ?? ''))) return sendJson(res, 400, { error: 'agent_id is required' });
    try {
      sendJson(res, 200, startHandover({ agentId: body.agent_id, studentId: body.student_id }));
    } catch (err) { fail(res, err); }
  },

  'POST /api/handover/cancel': async (req, res) => {
    let body;
    try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
    if (!ID_RE.test(String(body.id ?? '')) || !AGENT_ID_RE.test(String(body.agent_id ?? ''))) return sendJson(res, 400, { error: 'id and agent_id are required' });
    const v = cancelHandover(body.id, body.agent_id);
    if (!v) return sendJson(res, 404, { error: 'Unknown handoff' });
    sendJson(res, 200, v);
  },

  'GET /api/handover/status': (req, res) => {
    const q = new URL(req.url, 'http://local').searchParams;
    const id = q.get('id') || '';
    const agentId = q.get('agent_id') || '';
    if (!ID_RE.test(id) || !AGENT_ID_RE.test(agentId)) return sendJson(res, 400, { error: 'id and agent_id are required' });
    const v = getHandover(id, agentId);
    if (!v) return sendJson(res, 404, { error: 'Unknown handoff' });
    sendJson(res, 200, v);
  },
};
