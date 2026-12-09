import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../public/js/board/templates/expr.js';
import { buildTemplate, TEMPLATE_OPS } from '../public/js/board/templates/index.js';
import { validateOp, TEMPLATE_FIELDS } from '../public/js/board/ops.js';
import { tagToOp } from '../public/js/board/board-tags.js';

test('expr: precedence, implicit multiplication, functions; no eval', () => {
  assert.equal(compile('2x + 1')(3), 7);
  assert.equal(compile('x^2 - 3')(2), 1);
  assert.equal(compile('-x^2')(3), -9);
  assert.equal(compile('3(x+1)')(1), 6);
  assert.ok(Math.abs(compile('2sin(x)')(Math.PI / 2) - 2) < 1e-9);
  assert.ok(Math.abs(compile('sqrt(x) + pi')(4) - (2 + Math.PI)) < 1e-9);
  assert.throws(() => compile('alert(1)'));
  assert.throws(() => compile('2x +'));
});

const cases = {
  graph: { fn: '2x + 1; x^2 - 3', x: '-4,4', points: '(1,3)' },
  numberline: { min: '-5', max: '5', points: '-2, 3', shade: '-2..3', open: '3' },
  geometry: { shape: 'right_triangle', labels: 'A,B,C', sides: '4 cm, 5 cm, 3 cm', angles: '90°, 37°, 53°' },
  forces: { body: 'Box', forces: 'Weight: down: 20 N; Normal: up: 20 N; Push: right: 10 N; Friction: left' },
  circuit: { parts: 'battery; switch; bulb; resistor' },
  figure: { name: 'plant_cell', labels: 'cell wall; nucleus; vacuole; chloroplast' },
  timeline: { events: '1857: First War of Independence; 1919: Jallianwala Bagh; 1947: Independence' },
  sentence: { text: 'The quick fox jumped over the dog.', marks: 'The quick fox: subject; jumped: verb; over the dog: phrase' },
};

test('every template validates, builds valid SVG and exposes parts', () => {
  assert.deepEqual([...TEMPLATE_OPS].sort(), Object.keys(TEMPLATE_FIELDS).sort());
  for (const [name, data] of Object.entries(cases)) {
    const r = validateOp(tagToOp({ op: name, id: `${name}1`, ...data }), new Set());
    assert.ok(r.op, `${name}: ${r.error}`);
    const t = buildTemplate(r.op);
    assert.match(t.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/, name);
    assert.ok(t.w > 100 && t.h > 80, name);
    assert.ok(Object.keys(t.parts).length > 0, `${name} parts`);
    for (const [k, p] of Object.entries(t.parts)) {
      assert.match(k, /^[A-Za-z0-9_-]{1,16}$/, `${name} part name ${k}`);
      assert.ok(Number.isFinite(p.x + p.y + p.w + p.h) && p.w > 0 && p.h > 0, `${name}.${k} box`);
    }
  }
});

test('template parts are what Aria will refer to', () => {
  assert.ok(buildTemplate({ op: 'graph', ...cases.graph }).parts.f2);
  assert.ok(buildTemplate({ op: 'figure', ...cases.figure }).parts.nucleus);
  assert.ok(buildTemplate({ op: 'forces', ...cases.forces }).parts.weight);
  assert.ok(buildTemplate({ op: 'timeline', ...cases.timeline }).parts['1947']);
  assert.ok(buildTemplate({ op: 'sentence', ...cases.sentence }).parts.verb);
  assert.ok(buildTemplate({ op: 'numberline', ...cases.numberline }).parts['n-2']);
  assert.throws(() => buildTemplate({ op: 'figure', name: 'unicorn' }), /available/);
  // user text is escaped in SVG
  assert.doesNotMatch(buildTemplate({ op: 'sentence', text: '<script>x</script> is bad', marks: '' }).svg, /<script>/);
});
