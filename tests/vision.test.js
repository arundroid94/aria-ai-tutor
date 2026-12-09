// Phase 3: deterministic math check, observation normalisation, Aria message, intent, change detection, routes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { checkSteps, parseEquation } from '../services/math-check.js';
import { extractJson, normalizeObservation, withMathCheck } from '../services/vision/normalize.js';
import { buildObservationMessage, buildCameraOffMessage } from '../services/session-context.js';
import { toClientObservation } from '../routes/vision.js';
import { detectVisualIntent } from '../public/js/vision/intent.js';
import { ChangeDetector, signatureDiff } from '../public/js/vision/change-detector.js';
import { createServer } from '../server.js';

// ---- math check ----
test('math: parses linear equations incl. implicit multiplication and unicode', () => {
  assert.deepEqual(parseEquation('3(x − 2) = 2x + 1'), { a: 1, b: -7, variable: 'x' });
  assert.throws(() => parseEquation('x^2 = 4'), /non-linear/);
  assert.throws(() => parseEquation('2x + 3'), /single equation/);
});

test('math: finds the first wrong step (sign error) and carried errors', () => {
  const r = checkSteps('2x + 5 = 15', ['2x + 5 = 15', '2x = 15 + 5', '2x = 20', 'x = 10']);
  assert.equal(r.firstErrorIndex, 1);
  assert.equal(r.solution, '5');
  assert.equal(r.steps[2].followsPrevious, true);
});

test('math: verifies a fully correct solution', () => {
  const r = checkSteps('x/2 + 3 = 7', ['x/2 = 4', 'x = 8']);
  assert.equal(r.firstErrorIndex, null);
});

test('math: unsupported problems are never guessed', () => {
  assert.equal(checkSteps('x^2 = 4', ['x = 2']).supported, false);
});

// ---- normalisation ----
const RAW = {
  readable: true, confidence: 0.9, page_type: 'notebook', problem: '2x + 5 = 15',
  student_steps: ['2x + 5 = 15', '2x = 15 + 5'], suspected_error: { step: 2, description: 'sign error' },
  summary: 'Working for 2x + 5 = 15.', textbook_questions: [{ number: '5', statement: '2x + 5 = 15' }],
};

test('normalize: extracts JSON from fenced replies and coerces fields', () => {
  const obs = normalizeObservation(extractJson('```json\n' + JSON.stringify(RAW) + '\n```'));
  assert.equal(obs.pageType, 'notebook');
  assert.equal(obs.steps.length, 2);
  assert.equal(obs.suspectedError.step, 2);
  assert.throws(() => extractJson('no json here'));
});

test('math check overrides the model and the answer never reaches the browser', () => {
  const obs = withMathCheck(normalizeObservation(RAW));
  assert.equal(obs.mathCheck.status, 'error_found');
  assert.equal(obs.mathCheck.firstErrorStep, 2);
  const client = toClientObservation(obs);
  assert.equal(client.mathCheck.solution, undefined);
  assert.equal(client.mathCheck.firstErrorStep, 2);
});

test('Aria message: points to the mistake, keeps the answer private, asks for one hint', () => {
  const msg = buildObservationMessage(withMathCheck(normalizeObservation(RAW)), { question: 'check my second step' });
  assert.match(msg, /^\[NOTEBOOK OBSERVATION/);
  assert.match(msg, /FIRST MISTAKE/);
  assert.match(msg, /never say it/);
  assert.match(msg, /ONE guiding question/);
});

test('Aria message: unclear image asks to reposition, never guesses', () => {
  const msg = buildObservationMessage(withMathCheck(normalizeObservation({ readable: false, confidence: 0.2, unclear: 'blurry' })));
  assert.match(msg, /not clear enough/);
  assert.doesNotMatch(msg, /Problem:/);
  assert.match(buildCameraOffMessage('look at this'), /camera is off/);
});

// ---- intent ----
test('intent: detects check-work and textbook-question requests', () => {
  assert.deepEqual(detectVisualIntent('Can you check whether my second step is correct?'), { kind: 'check_work' });
  assert.deepEqual(detectVisualIntent('Can you explain question number five?'), { kind: 'textbook_question', questionNumber: 5 });
  assert.deepEqual(detectVisualIntent('help me with question 12'), { kind: 'textbook_question', questionNumber: 12 });
  assert.equal(detectVisualIntent('Is my answer right?')?.kind, 'check_work');
  assert.equal(detectVisualIntent('zara dekho na')?.kind, 'check_work'); // Hinglish
});

test('intent: ignores ordinary conversation', () => {
  for (const t of ['Hello Aria', 'I see, thanks', 'What is a variable?', 'Explain it in Hindi', 'ok']) {
    assert.equal(detectVisualIntent(t), null, t);
  }
});

// ---- change detector ----
const sig = (v) => new Uint8Array(768).fill(v);

test('change detector: settles after motion stops, only when page differs from baseline', () => {
  const d = new ChangeDetector({ settleMs: 1000 });
  d.feed(sig(100), 0);
  d.markBaseline(sig(100));
  assert.equal(d.isDirty(), false);
  assert.equal(d.feed(sig(160), 100), null); // hand moving / writing
  assert.equal(d.feed(sig(160), 600), null); // still, not settled yet
  assert.equal(d.feed(sig(160), 1700), 'settled');
  assert.equal(d.isDirty(), true);
  d.markBaseline();
  assert.equal(d.isDirty(), false);
  assert.ok(signatureDiff(sig(0), sig(255)) === 1);
});

test('change detector: motion that returns to the same page does not trigger', () => {
  const d = new ChangeDetector({ settleMs: 500 });
  d.feed(sig(100), 0); d.markBaseline();
  d.feed(sig(180), 100); // hand passes over
  d.feed(sig(100), 200);
  assert.equal(d.feed(sig(100), 900), null);
});

// ---- routes ----
let server; let base;
before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));
const post = (p, b) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });

test('vision routes: validation and unconfigured provider', async () => {
  assert.equal((await post('/api/vision/observe', {})).status, 400);
  assert.equal((await post('/api/vision/observe', { image: 'not base64!!' })).status, 400);
  assert.equal((await post('/api/vision/observe', { agent_id: 'abcd1234', camera_off: true })).status, 409);
  const res = await post('/api/vision/observe', { image: 'A'.repeat(400) });
  assert.equal(res.status, 503); // no keys under tests
  assert.equal((await post('/api/vision/deliver', { agent_id: 'abcd1234', observation_id: 'x' })).status, 404);
});

// ---- feedback-loop regression (injected /think text echoed back as a user turn) ----
import { normalizeTranscript } from '../public/js/voice/transcript-utils.js';
import { cleanQuestion, openContext, noteDelivery } from '../services/session-context.js';

test('loop guard: injected observation is a system turn, never a student request', () => {
  const echoed = buildObservationMessage(withMathCheck(normalizeObservation(RAW)), { question: 'check my step' });
  const [turn] = normalizeTranscript([{ uid: '0', turn_id: 3, text: echoed, status: 1 }], '42', '123456');
  assert.equal(turn.role, 'system');
  assert.equal(cleanQuestion(echoed), undefined);
  assert.doesNotMatch(buildObservationMessage(withMathCheck(normalizeObservation(RAW)), { question: echoed }), /student asked: "\[NOTEBOOK/i);
});

test('repeat guard: same work again → no repeated hint, escalate instead', () => {
  openContext('agent-rep-1', 'c');
  const obs = withMathCheck(normalizeObservation(RAW));
  assert.equal(noteDelivery('agent-rep-1', obs), 0);
  const repeats = noteDelivery('agent-rep-1', obs);
  assert.equal(repeats, 1);
  const msg = buildObservationMessage(obs, { question: 'check again', repeats });
  assert.match(msg, /NOT changed/);
  assert.match(msg, /Do not repeat/);
  const changed = withMathCheck(normalizeObservation({ ...RAW, student_steps: ['2x + 5 = 15', '2x = 15 - 5'] }));
  assert.equal(noteDelivery('agent-rep-1', changed), 0);
});

// ---- "let me take a look" then silence (regex missed the request) ----
import { isLookAcknowledgement } from '../public/js/vision/intent.js';
import { buildLookFailedMessage } from '../services/session-context.js';

test('trigger: wider student phrasing and Aria acknowledgement', () => {
  assert.equal(detectVisualIntent("I'm working on something. Can you check the camera and help me with the second step?")?.kind, 'check_work');
  assert.ok(isLookAcknowledgement('Sure, let me take a look.'));
  assert.ok(isLookAcknowledgement('Okay, let me see.'));
  assert.ok(!isLookAcknowledgement('Take a look at the sign of 5.'));
  assert.match(buildLookFailedMessage('check it'), /could not be read/);
});

// ---- dial 2: follow the page only while a problem is active ----
import { ProblemTracker } from '../public/js/vision/problem-tracker.js';
import { detectProblemStart, detectProblemEnd } from '../public/js/vision/intent.js';

test('problem phrases', () => {
  assert.equal(detectProblemStart("I'm doing question 5")?.label, 'Question 5');
  assert.equal(detectProblemStart("Let's solve this one")?.label, 'Current problem');
  assert.equal(detectProblemStart('Hello Aria'), null);
  assert.ok(detectProblemEnd("I'm done"));
  assert.ok(detectProblemEnd("next question please"));
  assert.ok(!detectProblemEnd('Is this done right?'));
});

test('tracker: starts on naming/explicit look, ends on done, solved or idle', () => {
  const p = new ProblemTracker({ idleMs: 1000 });
  assert.equal(p.active, false);
  p.onStudentText("I'm working on question 3", 0);
  assert.equal(p.active, true);
  assert.equal(p.label, 'Question 3');
  p.onStudentText("ok I'm done", 10);
  assert.equal(p.active, false);

  p.onObservation({ problem: '2x + 5 = 15', mathCheck: { status: 'error_found' } }, { explicit: true }, 0);
  assert.equal(p.active, true);
  p.onActivity(500);
  assert.equal(p.tick(1200), false);
  assert.equal(p.tick(1600), true); // idle
  assert.equal(p.endReason, 'idle');

  p.start('2x + 5 = 15', 0);
  p.onObservation({ problem: '2x + 5 = 15', mathCheck: { status: 'verified_correct' } }, { explicit: false }, 10);
  assert.equal(p.active, false);
  assert.equal(p.endReason, 'solved');

  // Auto-sync pre-reads alone never start following.
  p.onObservation({ problem: '3x = 9', mathCheck: { status: 'no_work' } }, { explicit: false }, 20);
  assert.equal(p.active, false);
});
