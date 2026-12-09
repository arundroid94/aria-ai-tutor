// Landing page: start intents (server) and presenter-mode helpers (browser, pure).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPlan, normalizeIntent } from '../services/session-intent.js';
import { createStats, metricLabel } from '../public/js/components/presenter.js';
import { buildTeacherInstructions } from '../services/teacher-prompt.js';

const profile = { last: { topics: [{ subject: 'Physics', topic: 'How a pulley works' }], nextSteps: ['Try a two-pulley system'] } };

test('intents: unknown → new; each card shapes greeting + instruction', () => {
  assert.equal(normalizeIntent('hack'), 'new');
  assert.deepEqual(startPlan({ intent: 'new', profile }), { greeting: null, instruction: '' });
  const c = startPlan({ intent: 'continue', profile });
  assert.match(c.greeting, /carry on with How a pulley works/);
  assert.match(c.instruction, /planned next step: Try a two-pulley system/);
  assert.deepEqual(startPlan({ intent: 'continue', profile: null }), { greeting: null, instruction: '' }, 'nothing to continue → normal start');
  assert.match(startPlan({ intent: 'practice', profile, weak: { skill: 'Mean of a data set' } }).greeting, /practice problems on Mean of a data set/);
  const hw = startPlan({ intent: 'homework' });
  assert.match(hw.greeting, /notebook under the camera/);
  assert.match(hw.instruction, /Sure, let me take a look/);
  assert.doesNotMatch(startPlan({ intent: 'continue', profile: { last: { topics: [{ topic: 'x^{2} [board]' }] } } }).greeting, /[[\]{}^]/, 'greeting is speakable');
});

test('teacher prompt: intent instruction for a new student keeps the "new student" line', () => {
  const p = buildTeacherInstructions({ grade: 6, memory: startPlan({ intent: 'homework' }).instruction });
  assert.match(p, /new student/);
  assert.match(p, /# How this lesson starts/);
});

test('presenter: rolling stats and labels', () => {
  const s = createStats(3);
  [100, 200, 300, 400].forEach((v) => s.add('llm', v));
  s.add('llm', NaN);
  assert.deepEqual(s.get('llm'), { last: 400, avg: 300 });
  assert.equal(s.get('tts'), null);
  assert.equal(metricLabel({ type: 'tts', name: 'ttfb' }), 'Voice (TTS) · TTFB');
  assert.equal(metricLabel({ type: 'llm' }), 'AI model (LLM)');
});
