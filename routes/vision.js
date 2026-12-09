// Visual intelligence routes (Phase 3).
//   POST /api/vision/observe  — analyse a notebook frame; optionally deliver it to Aria (/think)
//   POST /api/vision/deliver  — deliver an already-analysed (prefetched) observation to Aria
import { sendJson, readJson } from '../services/http.js';
import { config } from '../services/config.js';
import { analyzeImage } from '../services/vision/index.js';
import { thinkAgent, hasAgent, describeAgentError } from '../services/agora.js';
import {
  getContext, addObservation, findObservation, buildObservationMessage, buildCameraOffMessage,
  cleanQuestion, noteDelivery, buildLookFailedMessage,
} from '../services/session-context.js';
import { recordCheck } from '../services/memory/index.js';

const MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const SOURCES = ['voice', 'button', 'capture', 'auto'];
const AGENT_ID_RE = /^[A-Za-z0-9_\-:.]{4,128}$/;
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** What the browser may see: everything except the private reference answer. */
export function toClientObservation(obs) {
  if (!obs) return null;
  const { mathCheck, ...rest } = obs;
  if (!mathCheck) return rest;
  const { solution, ...safeCheck } = mathCheck;
  return { ...rest, mathCheck: safeCheck };
}

async function fail(res, err, label) {
  const { status, error } = describeAgentError(err);
  if (status >= 500 && status !== 503) console.error(`[vision] ${label} failed:`, err?.message || err);
  sendJson(res, status, { error });
}

export const visionRoutes = {
  'POST /api/vision/observe': async (req, res) => {
    let body;
    try { body = await readJson(req, Math.ceil(config.vision.maxImageBytes * 1.4)); } catch (err) {
      return sendJson(res, err.status || 400, { error: err.status === 413 ? 'Image too large' : err.message });
    }
    const agentId = body.agent_id ? String(body.agent_id) : null;
    const question = cleanQuestion(body.question);
    const source = SOURCES.includes(body.source) ? body.source : 'button';
    const mode = body.mode === 'prefetch' ? 'prefetch' : 'request';
    if (agentId && !AGENT_ID_RE.test(agentId)) return sendJson(res, 400, { error: 'Invalid agent_id' });

    // Camera off: tell Aria so she can ask the student to turn it on.
    if (body.camera_off) {
      if (!agentId || !hasAgent(agentId)) return sendJson(res, 409, { error: 'No active teacher session' });
      try {
        await thinkAgent(agentId, buildCameraOffMessage(question));
        return sendJson(res, 200, { delivered: true });
      } catch (err) { return fail(res, err, 'think'); }
    }

    const mimeType = MIME_TYPES.includes(body.mime_type) ? body.mime_type : 'image/jpeg';
    const image = typeof body.image === 'string' ? body.image.replace(/^data:[^;]+;base64,/, '') : '';
    if (!image || image.length < 100 || !B64_RE.test(image)) return sendJson(res, 400, { error: 'A base64 image is required' });

    try {
      const ctx = agentId ? getContext(agentId) : null;
      const obs = await analyzeImage({ imageBase64: image, mimeType, question, previousProblem: ctx?.problem });
      if (agentId) addObservation(agentId, { ...obs, source, question });

      let delivered = false;
      if (mode === 'request' && agentId && hasAgent(agentId)) {
        const repeats = noteDelivery(agentId, obs);
        await thinkAgent(agentId, buildObservationMessage(obs, { question, source, repeats }));
        delivered = true;
        recordCheck(agentId, obs);
      }
      sendJson(res, 200, { observation: toClientObservation(obs), delivered });
    } catch (err) {
      // Aria already said "let me take a look" — tell her it failed so she doesn't wait forever.
      if (mode === 'request' && agentId && hasAgent(agentId)) {
        thinkAgent(agentId, buildLookFailedMessage(question)).catch(() => {});
      }
      fail(res, err, 'observe');
    }
  },

  'POST /api/vision/deliver': async (req, res) => {
    let body;
    try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
    const agentId = String(body.agent_id ?? '');
    if (!AGENT_ID_RE.test(agentId)) return sendJson(res, 400, { error: 'agent_id is required' });
    const obs = findObservation(agentId, String(body.observation_id ?? ''));
    if (!obs) return sendJson(res, 404, { error: 'Observation not found' });
    const question = cleanQuestion(body.question);
    try {
      const repeats = noteDelivery(agentId, obs);
      await thinkAgent(agentId, buildObservationMessage(obs, { question, source: body.source, repeats }));
      recordCheck(agentId, obs);
      sendJson(res, 200, { delivered: true, observation: toClientObservation(obs) });
    } catch (err) {
      fail(res, err, 'deliver');
    }
  },
};
