import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMath, toTex, normMath } from '../public/js/board/speech-math.js';

test('extractMath finds spoken equations, not prose', () => {
  assert.deepEqual(extractMath('That is exactly right! So, we have: y = 10 - 6 = 4 Well done!'), ['y = 10 - 6 = 4']);
  assert.deepEqual(extractMath('When x is 2, we substitute it into the equation: y = 10 - 3 × 2 Now, let us multiply.'), ['y = 10 - 3 × 2']);
  assert.deepEqual(extractMath('So 6² = 36, and 6³ = 216.'), ['6² = 36', '6³ = 216']);
  assert.deepEqual(extractMath('x is 2 and y equals four.'), []);
  assert.deepEqual(extractMath('The answer is x = 1.67 roughly.'), ['x = 1.67']);
});

test('toTex + normMath let spoken and tagged maths match', () => {
  assert.equal(toTex('y = 10 - 3 × 2'), 'y = 10 - 3 \\times 2');
  assert.equal(toTex('6² = 36'), '6^{2} = 36');
  assert.equal(normMath(toTex('y = 10 − 6 = 4')), normMath('y = 10 - 6 = 4'));
  assert.equal(normMath('x = \\frac{10}{2}'), normMath('x = 10/2'));
  assert.equal(normMath('6^{2} = 6 \\times 6'), normMath(toTex('6² = 6 × 6')));
});

test('Greek letters and powers in spoken maths', () => {
  assert.deepEqual(extractMath('So 2I = π × π/2 = π²/2, which gives I = π²/4.'), ['2I = π × π/2 = π²/2', 'I = π²/4']);
  assert.equal(toTex('I = π²/4'), 'I = \\pi ^{2}/4');
  assert.equal(normMath(toTex('I = π²/4')), normMath('I = \\pi^{2}/4'));
});
