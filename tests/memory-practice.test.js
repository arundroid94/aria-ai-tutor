// Phase 6.4: adaptive practice — target choice, exact answer checking, Aria's instructions, route.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { weakTarget, lessonTarget } from '../public/js/memory/practice-target.js';
import { exactAnswer, normalizePractice, buildPracticeMessage, buildPracticePrompt, setPracticeLlm, generatePractice } from '../services/memory/practice.js';
import { buildTeacherInstructions } from '../services/teacher-prompt.js';
import { createServer } from '../server.js';

test('targets: repeated mistake → weakest skill → lesson', () => {
  const profile = {
    misconceptions: [{ id: 1, description: 'Sign error', times: 1, lastSeen: 5 }, { id: 2, skill: 'Two-step equations', description: 'Subtracts instead of dividing', times: 3, lastSeen: 1 }],
    skills: [{ label: 'Fractions', mastery: 0.3 }, { label: 'Ratios', mastery: 0.1 }, { label: 'Area', mastery: 0.9 }],
  };
  assert.deepEqual(weakTarget(profile), { kind: 'mistake', skill: 'Two-step equations', focus: 'Subtracts instead of dividing' });
  assert.deepEqual(weakTarget({ ...profile, misconceptions: [] }), { kind: 'skill', skill: 'Ratios', subject: undefined });
  assert.equal(weakTarget({ skills: [{ label: 'Area', mastery: 0.9 }] }), null);
  assert.equal(weakTarget(null), null);
  assert.deepEqual(lessonTarget('  Photosynthesis ', 'Biology'), { kind: 'lesson', skill: 'Photosynthesis', subject: 'Biology' });
  assert.equal(lessonTarget(''), null);
});

test('exactAnswer: equations and arithmetic are computed, not trusted', () => {
  assert.equal(exactAnswer({ type: 'equation', value: '3x + 4 = 19' }), 'x = 5');
  assert.equal(exactAnswer({ type: 'equation', value: '2(y - 1) = 7' }), 'y = 4.5');
  assert.equal(exactAnswer({ type: 'expression', value: '3/4 + 1/8' }), '0.875');
  assert.equal(exactAnswer({ type: 'expression', value: '7*8' }), '56');
  assert.equal(exactAnswer({ type: 'equation', value: 'x^2 = 4' }), null, 'non-linear → unverified');
  assert.equal(exactAnswer(null), null);
});

test('normalizePractice: wrong model answers are corrected; max 3; empty dropped', () => {
  const set = normalizePractice({ title: 'Two-step equations', problems: [
    { question: 'Solve 3x + 4 = 19.', tex: '3x + 4 = 19', check: { type: 'equation', value: '3x + 4 = 19' }, answer: 'x = 6', hint: 'Undo the + 4 first.' },
    { question: 'What gas do plants take in?', check: null, answer: 'Carbon dioxide' },
    { question: '', answer: 'x' },
    { question: 'Solve 5x = 20.', check: { type: 'equation', value: '5x = 20' }, answer: '4' },
    { question: 'Extra', answer: '1' },
  ] }, { skill: 'x' });
  assert.equal(set.problems.length, 3);
  assert.deepEqual(set.problems.map((p) => [p.answer, p.verified]), [['x = 5', true], ['Carbon dioxide', false], ['x = 4', true]]);
  assert.equal(normalizePractice({}, { skill: 'Fractions' }).title, 'Practice: Fractions');
});

test('practice message: private answers, one at a time, score at the end', () => {
  const m = buildPracticeMessage({ title: 'Fix it', problems: [{ question: 'Solve 3x + 4 = 19.', tex: '3x + 4 = 19', answer: 'x = 5', verified: true, hint: 'Undo + 4' }] },
    { kind: 'mistake', skill: 'Two-step equations', focus: 'Subtracts instead of dividing' });
  assert.match(m, /^\[SYSTEM — practice round/);
  assert.match(m, /Mistake to watch for: Subtracts instead of dividing/);
  assert.match(m, /answer: x = 5 \(exactly verified\)/);
  assert.match(m, /PRIVATE answers/);
  assert.match(m, /One problem at a time/);
  assert.match(buildPracticePrompt({ target: { skill: 'Fractions', subject: 'Maths', focus: 'Adds denominators' }, grade: 6 }), /Class 6[\s\S]*TARGET: Fractions \(Maths\)[\s\S]*MISTAKE TO ADDRESS: Adds denominators/);
  assert.match(buildTeacherInstructions({ grade: 8 }), /# Practice rounds/);
});

test('generatePractice: no key → 503; no usable problems → 502', async () => {
  setPracticeLlm(async () => null);
  await assert.rejects(generatePractice({ target: { skill: 'x' } }), (e) => e.status === 503);
  setPracticeLlm(async () => '{"problems":[]}');
  await assert.rejects(generatePractice({ target: { skill: 'x' } }), (e) => e.status === 502);
  setPracticeLlm(async () => '{"title":"T","problems":[{"question":"Solve 2x = 8.","check":{"type":"equation","value":"2x = 8"},"answer":"x = 3"}]}');
  const set = await generatePractice({ target: { skill: 'x' } });
  assert.equal(set.problems[0].answer, 'x = 4');
  setPracticeLlm(null);
});

let server; let base;
before(async () => { server = createServer(); await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => new Promise((r) => server.close(r)));

test('route: practice needs a live session', async () => {
  const res = await fetch(`${base}/api/memory/practice`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ student_id: '1b4e28ba-2fa1-41d2-883f-0016d3cca427', agent_id: 'no-such-agent', mode: 'lesson', topic: 'Fractions' }) });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /Start a session/);
});
