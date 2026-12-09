import test from 'node:test';
import assert from 'node:assert/strict';
import { planNotebook, describeNotebook, padBox } from '../public/js/board/notebook.js';
import { normBox } from '../services/vision/normalize.js';
import { validateOp } from '../public/js/board/ops.js';

const obs = (over = {}) => ({
  id: 'obs-abc-1',
  problem: '2x + 5 = 15',
  problemLatex: '2x + 5 = 15',
  steps: ['2x = 15 + 5', '2x = 20', 'x = 10'],
  questionBox: { x: 0.1, y: 0.1, w: 0.6, h: 0.08 },
  workBox: { x: 0.1, y: 0.25, w: 0.5, h: 0.4 },
  stepBoxes: [{ x: 0.12, y: 0.27, w: 0.3, h: 0.08 }, { x: 0.12, y: 0.38, w: 0.25, h: 0.08 }, { x: 0.12, y: 0.5, w: 0.2, h: 0.08 }],
  mathCheck: { status: 'error_found', firstErrorStep: 1, steps: [{ verdict: 'not_equivalent' }, { verdict: 'not_equivalent', followsPrevious: true }, { verdict: 'not_equivalent', followsPrevious: true }] },
  ...over,
});

test('normBox: fractions, arrays, 0–1000 scale, clamping, tiny boxes', () => {
  assert.deepEqual(normBox({ x: 0.1, y: 0.2, w: 0.3, h: 0.1 }), { x: 0.1, y: 0.2, w: 0.3, h: 0.1 });
  assert.deepEqual(normBox([100, 200, 300, 100]), { x: 0.1, y: 0.2, w: 0.3, h: 0.1 });
  assert.deepEqual(normBox({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }), { x: 0.9, y: 0.9, w: 0.1, h: 0.1 });
  assert.equal(normBox({ x: 0.1, y: 0.1, w: 0.001, h: 0.2 }), null);
  assert.equal(normBox(null), null);
});

test('planNotebook: photos, step regions relative to the working crop, mistake circled', () => {
  const p = planNotebook(obs());
  assert.equal(p.ids.question, 'nbqobsabc1');
  assert.deepEqual(p.photoBox, padBox(obs().questionBox));
  assert.deepEqual(Object.keys(p.work.parts), ['step1', 'step2', 'step3']);
  for (const r of Object.values(p.work.parts)) {
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1.0001 && r.y + r.h <= 1.0001, 'part inside the crop');
  }
  assert.deepEqual(p.marks.map((m) => `${m.op}:${m.part}`), ['circle:step1', 'note:step1']);
  // The ops it produces are valid board ops.
  const known = new Set([p.ids.work]);
  for (const m of p.marks) assert.ok(validateOp(m, known).op, m.op);
});

test('planNotebook: verified work gets ticks; error at step 3 ticks 1–2', () => {
  const ok = planNotebook(obs({ steps: ['2x = 10', 'x = 5', 'check'], mathCheck: { status: 'verified_correct', steps: [] } }));
  assert.deepEqual(ok.marks.map((m) => `${m.op}:${m.part}`), ['tick:step1', 'tick:step2', 'tick:step3']);
  const late = planNotebook(obs({ mathCheck: { status: 'error_found', firstErrorStep: 3, steps: [{ verdict: 'equivalent' }, { verdict: 'equivalent' }, { verdict: 'not_equivalent' }] } }));
  assert.deepEqual(late.marks.map((m) => `${m.op}:${m.part}`), ['tick:step1', 'tick:step2', 'circle:step3', 'note:step3']);
});

test('planNotebook: no boxes → typed question only; nothing on page → null', () => {
  const p = planNotebook(obs({ questionBox: null, stepBoxes: [] }));
  assert.equal(p.photoBox, null);
  assert.equal(p.work, null);
  assert.deepEqual(p.question, { tex: '2x + 5 = 15' });
  assert.equal(planNotebook({ id: 'o1', steps: [] }), null);
});

test('describeNotebook tells Aria the same ids and marks', () => {
  const d = describeNotebook(obs());
  assert.match(d, /"nbqobsabc1"/);
  assert.match(d, /"nbqobsabc1w"/);
  assert.match(d, /step1…step3|"step1"…"step3"/);
  assert.match(d, /circled in red: step1/);
});
