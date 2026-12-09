// Phase 6.1: learning memory — store, event rules, routes, browser recorder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../services/memory/store.js';
import { sanitizeEvents, checkEvent } from '../services/memory/events.js';
import { useStore, beginSession, finishSession, recordCheck } from '../services/memory/index.js';
import { opsToEvents, SessionRecorder } from '../public/js/memory/recorder.js';
import { createServer } from '../server.js';

const SID = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
const OTHER = '6fa459ea-ee8a-4ca4-894e-db77e160355e';

test('store: session lifecycle, events, listing, stale close, delete cascades', () => {
  const s = openStore(':memory:');
  s.startSession({ id: 'a', studentId: SID, grade: 8, now: 1000 });
  s.addEvents('a', [
    { ts: 1100, kind: 'topic', data: { subject: 'Maths', title: 'Linear equations' } },
    { ts: 1200, kind: 'step', data: { tex: '2x = 10' } },
    { ts: 1300, kind: 'step', data: { tex: 'x = 5' } },
  ]);
  assert.equal(s.endSession('a', 'stopped', 2000), true);
  assert.equal(s.endSession('a', 'stopped', 3000), false, 'ends once');
  s.startSession({ id: 'b', studentId: SID, now: 5000 });
  s.addEvents('b', [{ ts: 5500, kind: 'question', data: { text: 'Why is the sky blue?' } }]);

  const list = s.listSessions(SID);
  assert.deepEqual(list.map((x) => x.id), ['b', 'a']);
  assert.deepEqual(list[1].counts, { step: 2, topic: 1 });
  assert.deepEqual(list[1].topics, ['Maths: Linear equations']);
  assert.equal(list[1].endedAt, 2000);
  assert.equal(s.sessionEvents('a')[1].data.tex, '2x = 10');

  assert.equal(s.closeStale(), 1);
  assert.equal(s.getSession('b').endedAt, 5500, 'closed at last activity');
  assert.equal(s.getSession('b').endReason, 'server_restart');

  assert.deepEqual(s.deleteStudent(SID), { removed: true, sessions: 2 });
  assert.equal(s.getSession('a'), null);
  assert.deepEqual(s.sessionEvents('a'), []);
  s.close();
});

test('sanitizeEvents: allow-listed kinds, trimmed strings, no server-only kinds', () => {
  const now = 1_000_000_000;
  const out = sanitizeEvents([
    { kind: 'step', ts: now - 1000, data: { tex: '  x  =   5 ', extra: 'dropped' } },
    { kind: 'check', data: { status: 'verified_correct' } },  // server only
    { kind: 'transcript', data: { text: 'hello' } },           // never stored
    { kind: 'question', data: {} },                            // empty
    { kind: 'topic', ts: 5, data: { title: 'x'.repeat(500) } },
    null,
  ], now);
  assert.deepEqual(out[0], { ts: now - 1000, kind: 'step', data: { tex: 'x = 5' } });
  assert.equal(out.length, 2);
  assert.equal(out[1].ts, now, 'implausible ts → now');
  assert.equal(out[1].data.title.length, 120);
  assert.equal(sanitizeEvents(Array.from({ length: 100 }, () => ({ kind: 'step', data: { tex: 'a' } })), now).length, 40);
});

test('checkEvent keeps results only (no image)', () => {
  const e = checkEvent({ id: 'o1', readable: true, problem: '2x + 5 = 15', steps: ['2x = 10', 'x = 4'], image: 'AAAA',
    mathCheck: { status: 'error_found', firstErrorStep: 2, solution: '5' }, suspectedError: { description: 'divided wrongly' } }, 7);
  assert.deepEqual(e, { ts: 7, kind: 'check', data: { status: 'error_found', firstErrorStep: 2, problem: '2x + 5 = 15', steps: ['2x = 10', 'x = 4'], cause: 'divided wrongly' } });
  assert.equal(checkEvent({ readable: false }).data.status, 'unreadable');
});

test('opsToEvents: board ops → learning events (boxed line = answer)', () => {
  const lines = new Map();
  const ev = opsToEvents([
    { op: 'section', id: 's1', title: 'Powers', subject: 'Maths' },
    { op: 'question', id: 'q1', tex: '6^2 = ?' },
    { op: 'question', id: 'p1', image: { dataURL: 'data:…' } },
    { op: 'math', id: 'm1', tex: '6^2 = 36', note: 'multiply' },
    { op: 'highlight', target: 'm1' },
    { op: 'box', target: 'm1' },
    { op: 'box', target: 'nope' },
  ], lines, 1);
  assert.deepEqual(ev.map((e) => e.kind), ['topic', 'question', 'step', 'answer']);
  assert.equal(ev[3].data.tex, '6^2 = 36');
});

test('SessionRecorder: dedupes, batches, flushes on stop', async () => {
  globalThis.localStorage ??= { s: {}, getItem(k) { return this.s[k] ?? null; }, setItem(k, v) { this.s[k] = String(v); } };
  const sent = [];
  const r = new SessionRecorder({ send: async (p) => sent.push(p), end: async (p) => sent.push(p), interval: 1e6 });
  r.push([{ op: 'math', id: 'm1', tex: 'x = 1' }]); // not started → ignored
  r.start('sess1');
  r.push([{ op: 'math', id: 'm1', tex: 'x = 1' }]);
  r.push([{ op: 'math', id: 'm1', tex: 'x = 1' }]); // re-delivered
  r.stop();
  await new Promise((res) => setImmediate(res));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].session_id, 'sess1');
  assert.equal(sent[0].events.length, 1);
  assert.match(sent[0].student_id, /^[0-9a-f-]{36}$/);
  r.start('sess2');
  r.setTurns([{ role: 'student', text: 'hi' }, { role: 'system', text: '[NOTEBOOK OBSERVATION' }, { role: 'teacher', text: 'Hello' }]);
  r.stop();
  await new Promise((res) => setImmediate(res));
  assert.deepEqual(sent[1].transcript, [{ role: 'student', text: 'hi' }, { role: 'teacher', text: 'Hello' }]);
});

// ---- routes + agent linkage ----
let server; let base; let store;
before(async () => {
  store = openStore(':memory:');
  useStore(store);
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));
const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('routes: record, list, detail, ownership, forget', async () => {
  const sessionId = beginSession({ agentId: 'agent-1', studentId: SID, grade: 7 });
  assert.match(sessionId, /^[0-9a-f-]{36}$/);
  assert.equal(beginSession({ agentId: 'x', studentId: 'not-a-uuid' }), null);

  let res = await post('/api/memory/events', { student_id: SID, session_id: sessionId, events: [{ kind: 'topic', data: { title: 'Fractions' } }, { kind: 'step', data: { tex: '1/2 + 1/4 = 3/4' } }] });
  assert.deepEqual(await res.json(), { accepted: 2 });
  res = await post('/api/memory/events', { student_id: OTHER, session_id: sessionId, events: [{ kind: 'step', data: { tex: 'x' } }] });
  assert.equal(res.status, 404, 'another student cannot write to this session');

  assert.equal(recordCheck('agent-1', { id: 'o1', readable: true, steps: [], mathCheck: { status: 'no_work' } }), true);
  assert.equal(recordCheck('agent-1', { id: 'o1', readable: true, steps: [], mathCheck: { status: 'no_work' } }), false, 'once per observation');

  res = await fetch(`${base}/api/memory/sessions?student_id=${SID}`);
  const { sessions } = await res.json();
  assert.equal(sessions.length, 1);
  assert.deepEqual(sessions[0].counts, { check: 1, step: 1, topic: 1 });
  assert.equal(sessions[0].grade, 7);

  res = await fetch(`${base}/api/memory/session?student_id=${OTHER}&session_id=${sessionId}`);
  assert.equal(res.status, 404);
  res = await fetch(`${base}/api/memory/session?student_id=${SID}&session_id=${sessionId}`);
  assert.equal((await res.json()).session.events.length, 3);

  assert.equal(finishSession('agent-1'), true);
  assert.ok(store.getSession(sessionId).endedAt);
  res = await post('/api/memory/events', { student_id: SID, session_id: sessionId, events: [{ kind: 'answer', data: { tex: '3/4' } }] });
  assert.equal(res.status, 200, 'late flush right after stop is accepted');

  res = await post('/api/memory/forget', { student_id: SID });
  assert.deepEqual(await res.json(), { removed: true, sessions: 1 });
  res = await fetch(`${base}/api/memory/sessions?student_id=${SID}`);
  assert.deepEqual((await res.json()).sessions, []);
  res = await fetch(`${base}/api/memory/sessions?student_id=nope`);
  assert.equal(res.status, 400);
});

test('progress utils: levels, streak, grouping', async () => {
  const { levelOf, streakDays, whenText, groupSkills } = await import('../public/js/memory/progress-utils.js');
  assert.equal(levelOf(0.85).key, 'strong');
  assert.equal(levelOf(0.52).key, 'getting');
  assert.equal(levelOf(0.2).key, 'practising');
  const now = new Date(2026, 10, 4, 15).getTime();
  const day = (d, h = 10) => new Date(2026, 10, d, h).getTime();
  assert.equal(streakDays([day(4), day(3), day(2), day(2, 18), new Date(2026, 9, 20).getTime()], now), 3);
  assert.equal(streakDays([day(3), day(2)], now), 2, 'streak still counts if today has no session yet');
  assert.equal(streakDays([day(1)], now), 0);
  assert.equal(whenText(day(4), now), 'Today');
  assert.equal(whenText(day(3), now), 'Yesterday');
  const g = groupSkills([{ label: 'a', subject: 'Maths', mastery: 0.2, updatedAt: 1 }, { label: 'b', subject: 'Biology', mastery: 0.6, updatedAt: 5 }, { label: 'c', subject: 'Maths', mastery: 0.9, updatedAt: 2 }]);
  assert.deepEqual(g.map((x) => x.subject), ['Biology', 'Maths']);
  assert.deepEqual(g[1].skills.map((s) => s.label), ['c', 'a']);
});

test('store.overview: history with summaries, empty sessions hidden, resolved list', () => {
  const s = openStore(':memory:');
  s.startSession({ id: 'x', studentId: SID, now: 1000 });             // empty → hidden
  s.endSession('x', 'stopped', 2000);
  s.startSession({ id: 'y', studentId: SID, now: 3000 });
  s.addEvents('y', [{ ts: 3100, kind: 'topic', data: { subject: 'Maths', title: 'Fractions' } }]);
  s.endSession('y', 'stopped', 3000 + 5 * 60000);
  s.applySummary('y', { summary: 'You added fractions.', topics: [{ subject: 'Maths', topic: 'Fractions' }], skills: [], misconceptions: [{ description: 'Adds denominators' }], resolved: [], strengths: ['Careful working'], nextSteps: ['Mixed numbers'], preferences: {} });
  const id = s.profile(SID).misconceptions[0].id;
  s.startSession({ id: 'z', studentId: SID, now: 9000 });
  s.addEvents('z', [{ ts: 9100, kind: 'step', data: { tex: '1/2' } }]);
  s.applySummary('z', { summary: 'Fixed it.', topics: [], skills: [], misconceptions: [], resolved: [id], preferences: {} });
  const o = s.overview(SID);
  assert.deepEqual(o.sessions.map((x) => x.id), ['z', 'y']);
  assert.equal(o.sessions[1].minutes, 5);
  assert.deepEqual(o.sessions[1].topics, ['Maths: Fractions']);
  assert.deepEqual(o.sessions[1].strengths, ['Careful working']);
  assert.deepEqual(o.resolved.map((m) => m.description), ['Adds denominators']);
  assert.equal(o.profile.misconceptions.length, 0);
  s.close();
});
