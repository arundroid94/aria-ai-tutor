// Conversational AI routes (Phase 2). Shapes mirror the official Next.js quickstart API routes.
import { sendJson, readJson } from '../services/http.js';
import {
  buildUserToken, startAgent, stopAgent, describeAgentError, updateTeachingPrefs,
  generateChannelName, resolveUid, isValidChannel,
} from '../services/agora.js';
import { openContext, closeContext } from '../services/session-context.js';
import { beginSession, finishSession, memoryForSession } from '../services/memory/index.js';
import { startPlan, normalizeIntent } from '../services/session-intent.js';
import { weakTarget } from '../public/js/memory/practice-target.js';

const AGENT_ID_RE = /^[A-Za-z0-9_\-:.]{4,128}$/;

async function fail(res, err, label) {
  const { status, error } = describeAgentError(err);
  if (status >= 500 && status !== 503) console.error(`[agent] ${label} failed:`, err?.message || err);
  sendJson(res, status, { error });
}

export const agentRoutes = {
  // Quickstart: GET /api/generate-agora-token?uid=&channel=
  'GET /api/agora/token': async (req, res) => {
    const params = new URL(req.url, 'http://local').searchParams;
    const channel = params.get('channel') || generateChannelName();
    if (!isValidChannel(channel)) return sendJson(res, 400, { error: 'Invalid channel name' });
    try {
      sendJson(res, 200, await buildUserToken({ uid: resolveUid(params.get('uid')), channel }));
    } catch (err) {
      fail(res, err, 'token');
    }
  },

  // Quickstart: POST /api/invite-agent { requester_id, channel_name }
  'POST /api/agent/start': async (req, res) => {
    let body;
    try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
    const { requester_id: requesterUid, channel_name: channel } = body;
    if (!isValidChannel(channel) || !/^\d{1,10}$/.test(String(requesterUid ?? ''))) {
      return sendJson(res, 400, { error: 'channel_name and numeric requester_id are required' });
    }
    try {
      const g = Number(body.grade);
      const grade = Number.isInteger(g) && g >= 1 && g <= 12 ? g : undefined;
      const name = 'Aria';
      const mem = memoryForSession(body.student_id, name); // returning student → what the tutor remembers + greeting
      // Landing-page card → opening greeting + one instruction (continue / practice / homework / new).
      const intent = normalizeIntent(body.intent);
      const plan = startPlan({ intent, profile: mem?.profile, weak: weakTarget(mem?.profile), name });
      const memory = [mem?.memory, plan.instruction].filter(Boolean).join('\n\n');
      const greeting = plan.greeting || mem?.greeting || null;
      const { agentId, avatar } = await startAgent({ channel, requesterUid, grade, avatar: body.avatar !== false, memory, greeting, prefs: body.prefs });
      openContext(agentId, channel);
      const sessionId = beginSession({ agentId, studentId: body.student_id, grade: grade ?? null });
      sendJson(res, 200, { agent_id: agentId, session_id: sessionId, returning: Boolean(mem), intent, avatar, create_ts: Math.floor(Date.now() / 1000), state: 'STARTING' });
    } catch (err) {
      fail(res, err, 'start');
    }
  },

  // Teaching Preferences changed during a lesson: POST { agent_id, prefs: { style, speed, language } }
  'POST /api/agent/prefs': async (req, res) => {
    let body;
    try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
    if (!AGENT_ID_RE.test(String(body.agent_id ?? ''))) return sendJson(res, 400, { error: 'agent_id is required' });
    try {
      sendJson(res, 200, await updateTeachingPrefs(body.agent_id, body.prefs));
    } catch (err) {
      fail(res, err, 'prefs');
    }
  },

  // Quickstart: POST /api/stop-conversation { agent_id }
  'POST /api/agent/stop': async (req, res) => {
    let body;
    try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
    if (!AGENT_ID_RE.test(String(body.agent_id ?? ''))) return sendJson(res, 400, { error: 'agent_id is required' });
    closeContext(body.agent_id);
    finishSession(body.agent_id, 'stopped');
    try {
      sendJson(res, 200, { success: true, ...(await stopAgent(body.agent_id)) });
    } catch (err) {
      fail(res, err, 'stop');
    }
  },
};
