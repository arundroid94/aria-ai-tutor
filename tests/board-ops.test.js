import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOp, validateOps, markEquals, normalizeMermaid } from '../public/js/board/ops.js';
import { createLayout, startSection, placeBlock, placeMath, placeNote, findOverlaps, fitMain, wrapText, notesX, L } from '../public/js/board/layout.js';

test('ops: content ops need unique ids; annotations need existing targets', () => {
  const known = new Set();
  assert.ok(validateOp({ op: 'section', id: 's1', title: 'Q5' }, known).op);
  assert.ok(validateOp({ op: 'math', id: 'm1', tex: '2x+5=15' }, known).op);
  assert.match(validateOp({ op: 'math', id: 'm1', tex: 'x=5' }, known).error, /already/);
  assert.match(validateOp({ op: 'highlight', target: 'nope' }, known).error, /not on the board/);
  const h = validateOp({ op: 'highlight', target: 'm1', part: 'p1', color: 'pink' }, known).op;
  assert.equal(h.color, 'yellow'); // unknown colour → default
  assert.match(validateOp({ op: 'diagram', id: 'd1', mermaid: 'sequenceDiagram\nA->>B: hi' }, known).error, /flowchart/);
  assert.ok(validateOp({ op: 'diagram', id: 'd1', mermaid: 'flowchart LR\nA-->B' }, known).op);
  assert.match(validateOp({ op: 'question', id: 'q1', image: { dataURL: 'https://x/y.png', width: 1, height: 1 } }, known).error, /needs text/);
  assert.match(validateOp({ op: 'bogus' }, known).error, /unknown op/);
  const er = validateOp({ op: 'erase', target: 'm1' }, known).op;
  assert.equal(er.target, 'm1');
  assert.ok(!known.has('m1'));
});

test('ops: table normalised, region clamped, batch reports rejects', () => {
  const known = new Set();
  const t = validateOp({ op: 'table', id: 't1', rows: [['a', 'b', 'c'], ['d']] }, known).op;
  assert.deepEqual(t.rows[1], ['d', '', '']);
  const c = validateOp({ op: 'circle', target: 't1', region: { x: -1, y: 0.2, w: 0.3, h: 2 } }, known).op;
  assert.deepEqual(c.region, { x: 0, y: 0.2, w: 0.3, h: 1 });
  const { ops, rejected } = validateOps([{ op: 'text', id: 'x1', text: 'hi' }, { op: 'box', target: 'zz' }], known);
  assert.equal(ops.length, 1);
  assert.equal(rejected.length, 1);
});

test('markEquals marks the first top-level =; normalizeMermaid de-circles nodes', () => {
  assert.equal(markEquals('2x + 5 = 15'), '2x + 5 \\cssId{eq}{=} 15');
  assert.equal(markEquals('\\frac{a=b}{c} = d'), '\\frac{a=b}{c} \\cssId{eq}{=} d');
  assert.equal(markEquals('x \\cssId{eq}{=} 5'), 'x \\cssId{eq}{=} 5');
  assert.equal(normalizeMermaid('P((Photosynthesis)) --> G'), 'P(Photosynthesis) --> G');
});

test('layout: sections stack, maths aligns on =, notes never overlap', () => {
  const lay = createLayout();
  startSection(lay, 40);
  const q = placeBlock(lay, 600, 60, { kind: 'question' });
  const m1 = placeMath(lay, 300, 40, 150);
  const m2 = placeMath(lay, 200, 40, 60);
  assert.equal(m1.x + 150, m2.x + 60, '= columns aligned');
  assert.ok(m1.y >= q.y + q.h, 'maths below question');
  const n1 = placeNote(lay, m1, 260, 40);
  const n2 = placeNote(lay, m1, 260, 80); // second note on the same line → pushed down
  assert.equal(n1.x, notesX(lay));
  assert.ok(n2.y >= n1.y + n1.h);
  const d = placeBlock(lay, 700, 300, { kind: 'diagram' });
  startSection(lay, 40);
  const next = placeBlock(lay, 500, 50);
  assert.ok(next.y > d.y + d.h + L.GAP.section - 1, 'next section below previous');
  assert.deepEqual(findOverlaps(lay), []);
});

test('layout helpers: fit + wrap', () => {
  assert.deepEqual(fitMain(1440, 200), { w: 720, h: 100, scale: 0.5 });
  const measure = (s) => s.length * 10;
  assert.equal(wrapText('one two three four', 100, measure), 'one two\nthree four');
});
