// Backend client. All server calls go through here.

async function request(path, { timeout = 5000, ...init } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(path, { ...init, signal: ctrl.signal, headers: { Accept: 'application/json', ...init.headers } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body.error || `HTTP ${res.status}`), { status: res.status });
    return body;
  } catch (err) {
    if (err.name === 'AbortError') throw Object.assign(new Error('The server took too long to respond.'), { status: 504 });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const post = (path, body, timeout) =>
  request(path, { method: 'POST', timeout, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const api = {
  health: () => request('/api/health', { timeout: 3000 }),
  config: () => request('/api/config'),

  // Conversational AI (Phase 2)
  agoraToken: ({ uid, channel } = {}) => {
    const q = new URLSearchParams();
    if (uid) q.set('uid', uid);
    if (channel) q.set('channel', channel);
    return request(`/api/agora/token${q.size ? `?${q}` : ''}`);
  },
  startAgent: ({ uid, channel, grade, avatar, studentId, intent, prefs }) => post('/api/agent/start', { requester_id: uid, channel_name: channel, grade, avatar, student_id: studentId, intent, prefs }, 30000),
  updateTeachingPrefs: (agentId, prefs) => post('/api/agent/prefs', { agent_id: agentId, prefs }, 10000),
  stopAgent: (agentId) => post('/api/agent/stop', { agent_id: agentId }, 10000),

  // Visual intelligence (Phase 3)
  observe: (payload) => post('/api/vision/observe', payload, 35000),
  deliverObservation: (payload) => post('/api/vision/deliver', payload, 10000),

  // Human-tutor handoff (PSTN)
  handoverStart: ({ agentId, studentId }) => post('/api/handover/start', { agent_id: agentId, student_id: studentId }, 15000),
  handoverCancel: ({ id, agentId }) => post('/api/handover/cancel', { id, agent_id: agentId }, 8000),
  handoverStatus: ({ id, agentId }) => request(`/api/handover/status?id=${encodeURIComponent(id)}&agent_id=${encodeURIComponent(agentId)}`, { timeout: 8000 }),

  // Learning memory (Phase 6)
  memoryEvents: (payload) => post('/api/memory/events', payload, 8000),
  memoryEnd: (payload) => post('/api/memory/end', payload, 8000),
  memoryEndBeacon: (payload) => navigator.sendBeacon?.('/api/memory/end', new Blob([JSON.stringify(payload)], { type: 'application/json' })),
  memoryOverview: (studentId) => request(`/api/memory/overview?student_id=${encodeURIComponent(studentId)}`),
  memoryForget: (studentId) => post('/api/memory/forget', { student_id: studentId }, 8000),
  memoryPractice: (payload) => post('/api/memory/practice', payload, 40000),
  memoryProfile: (studentId) => request(`/api/memory/profile?student_id=${encodeURIComponent(studentId)}`),

  /** Fire-and-forget stop that survives page unload. */
  stopAgentBeacon(agentId) {
    const blob = new Blob([JSON.stringify({ agent_id: agentId })], { type: 'application/json' });
    return navigator.sendBeacon?.('/api/agent/stop', blob);
  },
};
