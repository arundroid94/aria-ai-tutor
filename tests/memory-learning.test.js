// Phase 6.2: summaries, skills, misconceptions, and what Aria is told about a returning student.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../services/memory/store.js';
import { skillKey, updateMastery, describeMemory, greetingFor, daysAgo } from '../services/memory/learning.js';
import { sanitizeTranscript, normalizeSummary, basicSummary, buildSummaryPrompt, summarizeSession, setSummaryLlm } from '../services/memory/summarize.js';
import { useStore, beginSession, memoryForSession } from '../services/memory/index.js';
import { buildTeacherInstructions } from '../services/teacher-prompt.js';
import { createServer } from '../server.js';

const SID = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
const DAY = 86400000;

test('skillKey + updateMastery', () => {
  assert.equal(skillKey('Maths', 'Solving  Two-step equations!'), 'maths|solving two step equations');
  assert.equal(skillKey('', 'x'), 'general|x');
  assert.equal(updateMastery(null, 'struggling'), 0.2);
  assert.equal(updateMastery(0.2, 'mastered'), 0.52);
  assert.equal(updateMastery(0.5, 'bogus'), 0.5);
});

test('sanitizeTranscript: roles, injected context dropped, capped', () => {
  const t = sanitizeTranscript([
    { role: 'student', text: '  what is  2 + 2 ' }, { role: 'system', text: 'x' }, { role: 'teacher', text: '[NOTEBOOK OBSERVATION — …' },
    { role: 'teacher', text: 'Four.' }, ...Array.from({ length: 100 }, () => ({ role: 'student', text: 'y'.repeat(900) })),
  ]);
  assert.ok(t.length <= 60);
  assert.ok(t.every((x) => x.text.length <= 600));
  assert.ok(t.reduce((n, x) => n + x.text.length, 0) <= 20000);
  assert.deepEqual(sanitizeTranscript([{ role: 'student', text: '  what is  2 + 2 ' }]), [{ role: 'student', text: 'what is 2 + 2' }]);
});

test('normalizeSummary: validates outcomes, ids, preferences', () => {
  const known = { misconceptions: [{ id: 4, description: 'old' }, { id: 9, description: 'other' }] };
  const s = normalizeSummary({
    summary: 'You solved equations.', topics: [{ subject: 'Maths', topic: 'Linear equations' }, {}],
    skills: [{ skill: 'Two-step equations', subject: 'Maths', outcome: 'Progressing' }, { skill: 'x', outcome: 'great' }],
    misconceptions: [{ description: 'Subtracts instead of dividing', same_as: 4 }, { description: 'New one', same_as: 77 }, { skill: 'no desc' }],
    resolved_misconceptions: [9, 4, 123], preferences: { mode: 'worked', language: 'klingon' }, next_steps: ['Practise more'],
  }, known);
  assert.deepEqual(s.skills.map((k) => k.outcome), ['progressing']);
  assert.deepEqual(s.misconceptions.map((m) => m.sameAs), [4, undefined]);
  assert.deepEqual(s.resolved, [9], 'a misconception seen again is not resolved; unknown ids dropped');
  assert.deepEqual(s.preferences, { mode: 'worked', language: null });
  assert.equal(s.topics.length, 1);
  assert.equal(normalizeSummary(null).summary, 'Short session.');
});

test('basicSummary from events only', () => {
  const s = basicSummary([
    { kind: 'topic', data: { subject: 'Maths', title: 'Fractions' } }, { kind: 'topic', data: { subject: 'Maths', title: 'Fractions' } },
    { kind: 'check', data: { status: 'error_found' } }, { kind: 'check', data: { status: 'verified_correct' } },
  ]);
  assert.equal(s.topics.length, 1);
  assert.match(s.summary, /Fractions.*1 of 2 notebook checks were fully correct/);
});

test('summary prompt contains events, known skills/misconceptions and the conversation', () => {
  const p = buildSummaryPrompt({ grade: 7, events: [{ kind: 'check', data: { status: 'error_found', firstErrorStep: 2, steps: ['2x = 10', 'x = 8'] } }],
    transcript: [{ role: 'student', text: 'I think x is 8' }], known: { skills: [{ label: 'Linear equations', subject: 'Maths' }], misconceptions: [{ id: 3, description: 'Sign errors' }] } });
  assert.match(p, /Class 7/);
  assert.match(p, /first wrong step 2/);
  assert.match(p, /student wrote: 2x = 10 \| x = 8/);
  assert.match(p, /- Linear equations \(Maths\)/);
  assert.match(p, /id 3: Sign errors/);
  assert.match(p, /Student: I think x is 8/);
});

test('store.applySummary folds skills, misconceptions and preferences; profile reads them back', () => {
  const s = openStore(':memory:');
  s.startSession({ id: 'a', studentId: SID, grade: 8, now: 1000 });
  assert.equal(s.profile(SID), null);
  s.endSession('a', 'stopped', 2000);
  s.applySummary('a', { summary: 'You practised equations.', topics: [{ subject: 'Maths', topic: 'Linear equations' }], nextSteps: ['Try word problems'],
    skills: [{ skill: 'Two-step equations', subject: 'Maths', outcome: 'struggling' }, { skill: 'Adding fractions', subject: 'Maths', outcome: 'mastered' }],
    misconceptions: [{ skill: 'Two-step equations', description: 'Subtracts instead of dividing' }], resolved: [], preferences: { mode: 'worked', language: null } }, { now: 2000 });
  assert.equal(s.applySummary('a', { summary: 'x' }), false, 'once per session');

  let p = s.profile(SID);
  assert.equal(p.sessions, 1);
  assert.equal(p.last.summary, 'You practised equations.');
  assert.deepEqual(p.skills.map((k) => [k.label, k.mastery]).sort(), [['Adding fractions', 1], ['Two-step equations', 0.2]]);
  assert.equal(p.misconceptions.length, 1);
  assert.deepEqual(p.prefs, { mode: 'worked' });
  const misId = p.misconceptions[0].id;

  s.startSession({ id: 'b', studentId: SID, now: 5000 });
  s.applySummary('b', { summary: 'Better!', topics: [], skills: [{ skill: 'two-step EQUATIONS', subject: 'maths', outcome: 'mastered' }],
    misconceptions: [], resolved: [misId], preferences: { mode: null, language: 'hinglish' } }, { now: 6000 });
  p = s.profile(SID);
  assert.equal(p.sessions, 2);
  assert.equal(p.last.summary, 'Better!');
  assert.equal(p.skills.find((k) => k.key === 'maths|two step equations').mastery, 0.52);
  assert.equal(p.skills.find((k) => k.key === 'maths|two step equations').attempts, 2);
  assert.equal(p.misconceptions.length, 0, 'resolved');
  assert.deepEqual(p.prefs, { mode: 'worked', language: 'hinglish' });
  s.close();
});

test('describeMemory + greeting', () => {
  const now = Date.parse('2026-11-04T12:00:00');
  assert.equal(describeMemory(null), '');
  const profile = {
    sessions: 3,
    last: { endedAt: now - 2 * DAY, summary: 'You practised equations.', topics: [{ subject: 'Maths', topic: 'Linear equations' }], nextSteps: ['Word problems'] },
    skills: [{ label: 'Two-step equations', mastery: 0.3 }, { label: 'Adding fractions', mastery: 0.9 }],
    misconceptions: [{ id: 1, description: 'Subtracts instead of dividing' }],
    prefs: { mode: 'worked', language: 'hinglish' },
  };
  const m = describeMemory(profile, now);
  assert.match(m, /Sessions so far: 3\. Last session \(2 days ago\): You practised equations\./);
  assert.match(m, /Planned next: Word problems/);
  assert.match(m, /Still practising: Two-step equations/);
  assert.match(m, /Mistakes to watch for: Subtracts instead of dividing/);
  assert.match(m, /Already strong at: Adding fractions/);
  assert.match(m, /WORKED EXAMPLES/);
  assert.match(m, /Hinglish/);
  assert.ok(m.length < 1200);
  assert.match(greetingFor(profile), /Welcome back!.*Linear equations/);
  assert.equal(greetingFor({ last: { topics: [] } }), null);
  assert.equal(daysAgo(now - 3600000, now), 'earlier today');
  assert.match(buildTeacherInstructions({ grade: 8, memory: m }), /What you remember about this student/);
  assert.match(buildTeacherInstructions({ grade: 8 }), /new student/);
});

test('summarizeSession: LLM path, basic fallback, empty sessions skipped', async () => {
  const s = openStore(':memory:');
  s.startSession({ id: 'e', studentId: SID });
  assert.equal((await summarizeSession(s, 'e', [{ role: 'student', text: 'hi' }])).status, 'empty');

  s.startSession({ id: 'l', studentId: SID });
  s.addEvents('l', [{ ts: 1, kind: 'topic', data: { subject: 'Biology', title: 'Photosynthesis' } }]);
  let seen;
  setSummaryLlm(async ({ user }) => { seen = user; return '```json\n{"summary":"You learned photosynthesis.","topics":[{"subject":"Biology","topic":"Photosynthesis"}],"skills":[{"skill":"Inputs of photosynthesis","subject":"Biology","outcome":"progressing"}]}\n```'; });
  assert.deepEqual(await summarizeSession(s, 'l', [{ role: 'student', text: 'What does a leaf need?' }]), { status: 'saved', source: 'llm' });
  assert.match(seen, /TOPIC Biology: Photosynthesis/);
  assert.equal(s.getSummary('l').summary, 'You learned photosynthesis.');
  assert.equal((await summarizeSession(s, 'l')).status, 'exists');

  s.startSession({ id: 'f', studentId: SID });
  s.addEvents('f', [{ ts: 1, kind: 'topic', data: { subject: 'Maths', title: 'Fractions' } }]);
  setSummaryLlm(async () => { throw new Error('rate limited'); });
  assert.deepEqual(await summarizeSession(s, 'f'), { status: 'saved', source: 'basic' });
  setSummaryLlm(null);
  s.close();
});

// ---- end-to-end through the routes ----
let server; let base; let store;
before(async () => {
  store = openStore(':memory:');
  useStore(store);
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { setSummaryLlm(null); return new Promise((r) => server.close(r)); });

test('route /api/memory/end summarises (transcript not stored) → next session remembers', async () => {
  let transcriptSeen = '';
  setSummaryLlm(async ({ user }) => { transcriptSeen = user; return JSON.stringify({ summary: 'You worked on fractions.', topics: [{ subject: 'Maths', topic: 'Fractions' }], skills: [{ skill: 'Adding fractions', subject: 'Maths', outcome: 'struggling' }], misconceptions: [{ description: 'Adds the denominators' }] }); });
  assert.equal(memoryForSession(SID), null, 'new student');
  const sessionId = beginSession({ agentId: 'ag-9', studentId: SID, grade: 6 });
  const res = await fetch(`${base}/api/memory/end`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ student_id: SID, session_id: sessionId, events: [{ kind: 'topic', data: { subject: 'Maths', title: 'Fractions' } }],
      transcript: [{ role: 'student', text: 'Is 1/2 + 1/3 = 2/5?' }, { role: 'teacher', text: 'Not quite.' }] }) });
  assert.deepEqual(await res.json(), { accepted: 1, summarizing: true });
  for (let i = 0; i < 50 && !store.hasSummary(sessionId); i++) await new Promise((r) => setTimeout(r, 10));
  assert.match(transcriptSeen, /Is 1\/2 \+ 1\/3 = 2\/5\?/);

  const detail = await (await fetch(`${base}/api/memory/session?student_id=${SID}&session_id=${sessionId}`)).json();
  assert.equal(detail.session.summary.summary, 'You worked on fractions.');
  assert.ok(!JSON.stringify(detail).includes('2/5'), 'transcript is never stored');

  const prof = await (await fetch(`${base}/api/memory/profile?student_id=${SID}`)).json();
  assert.match(prof.memory, /Mistakes to watch for: Adds the denominators/);
  const mem = memoryForSession(SID);
  assert.match(mem.greeting, /Fractions/);
  assert.match(mem.memory, /Still practising: Adding fractions/);
});
