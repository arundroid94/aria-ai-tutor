import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTags, stripTags, tagToOp, flowToMermaid, rowsFromString, slug } from '../public/js/board/board-tags.js';
import { validateOp } from '../public/js/board/ops.js';

const reply = 'Here is the question. [board {"op":"question","id":"q1","tex":"\\\\text{Solve: } 2x + 5 = 15"}] First we remove the plus five. [board {"op":"highlight","target":"q1","part":"+ 5"}] Then';

test('parseTags: complete tags in order, braces inside TeX and strings are fine', () => {
  const tags = parseTags(reply);
  assert.equal(tags.length, 2);
  assert.equal(tags[0].data.op, 'question');
  assert.equal(tags[0].data.tex, '\\text{Solve: } 2x + 5 = 15');
  assert.equal(tags[1].data.target, 'q1');
  const tricky = parseTags('ok [board {"op":"text","id":"t1","text":"a } b ] c"}] done');
  assert.equal(tricky.length, 1);
  assert.equal(tricky[0].data.text, 'a } b ] c');
});

test('parseTags: incomplete trailing tag waits; bad JSON reported', () => {
  assert.equal(parseTags('Hi [board {"op":"math","id":"m1","tex":"2x').length, 0);
  assert.equal(parseTags('Hi [board {"op":"math"} ').length, 0);
  const bad = parseTags('x [board {"op": nope}] y');
  assert.equal(bad.length, 1);
  assert.ok(bad[0].error);
});

test('stripTags: spoken text only, partial tag hidden', () => {
  assert.equal(stripTags(reply), 'Here is the question. First we remove the plus five. Then');
  assert.equal(stripTags('Look here [board {"op":"text","id":"a","text":"x'), 'Look here');
});

test('compact forms: flow → Mermaid with slug ids, rows → table', () => {
  const m = flowToMermaid('Sunlight > Photosynthesis; Water > Photosynthesis; Photosynthesis > Glucose: makes', 'LR');
  assert.match(m, /^flowchart LR/);
  assert.match(m, /sunlight\("Sunlight"\) --> photosynthesis\("Photosynthesis"\)/);
  assert.match(m, /water\("Water"\) --> photosynthesis\n/);
  assert.match(m, /photosynthesis -->\|makes\| glucose\("Glucose"\)/);
  assert.deepEqual(rowsFromString('In|Out; Water|Oxygen'), [['In', 'Out'], ['Water', 'Oxygen']]);
  assert.equal(slug('Carbon dioxide (CO2)'), 'carbon_dioxide_co2');
});

test('tagToOp output validates against the board schema', () => {
  const known = new Set();
  const d = tagToOp({ op: 'diagram', id: 'd1', flow: 'A > B', dir: 'TD' });
  assert.ok(validateOp(d, known).op);
  const t = tagToOp({ op: 'table', id: 't1', rows: 'a|b; c|d' });
  assert.ok(validateOp(t, known).op);
  const h = tagToOp({ op: 'highlight', target: 'd1', node: 'B' });
  assert.equal(h.node, 'b');
  assert.ok(validateOp(h, known).op);
  const cell = tagToOp({ op: 'highlight', target: 't1', node: 'r1c0' });
  assert.equal(cell.node, 'r1c0');
  assert.equal(tagToOp({ op: 'question', id: 'q', image: { dataURL: 'data:image/png;base64,AA' }, text: 'x' }).image, undefined);
});

test('slug avoids Mermaid pitfalls', () => {
  assert.equal(slug('End'), 'n_end');
  assert.equal(slug('Oxygen'), 'n_oxygen');
  assert.equal(slug('42 apples'), 'n_42_apples');
});

test('repairEscapes: single-backslash TeX survives JSON (\\times, \\frac, \\sqrt)', async () => {
  const { repairEscapes } = await import('../public/js/board/board-tags.js');
  const raw = '{"op":"math","id":"m1","tex":"6^2 = 6 \\times 6 = \\frac{72}{2} + \\sqrt{0}","note":"line\\n2"}';
  const data = JSON.parse(repairEscapes(raw));
  assert.equal(data.tex, '6^2 = 6 \\times 6 = \\frac{72}{2} + \\sqrt{0}');
  assert.equal(data.note, "line\n2"); // a real newline escape is kept
  assert.equal(JSON.parse(repairEscapes('{"t":"a \\\\frac b"}')).t, 'a \\frac b'); // already escaped
  const tags = parseTags('ok [board {"op":"math","id":"m2","tex":"x = \\frac{5}{3}"}]');
  assert.equal(tags[0].data.tex, 'x = \\frac{5}{3}');
});

test('speechText + prettyText: readable transcript and board text', async () => {
  const { speechText, prettyText } = await import('../public/js/board/board-tags.js');
  assert.equal(speechText('So \\(6^6\\) is \\(6 \\times 6\\). [board {"op":"clear"}] Done'), 'So 6⁶ is 6 × 6. Done');
  assert.equal(prettyText('6^2 = 36, 6^{10}'), '6² = 36, 6¹⁰');
});

test('texAsProse: sentences in TeX become board text; real maths stays TeX', async () => {
  const { texAsProse } = await import('../public/js/board/board-tags.js');
  assert.equal(texAsProse('\\text{Find the mean of the numbers 4, 8, 12, 16, and 20.}'), 'Find the mean of the numbers 4, 8, 12, 16, and 20.');
  assert.equal(texAsProse('Find the mean of 3, 5 and 7'), 'Find the mean of 3, 5 and 7');
  assert.equal(texAsProse('\\text{Mean} = \\frac{\\text{sum of all values}}{\\text{number of values}}'), null, 'fraction stays maths');
  assert.equal(texAsProse('x = 5 \\text{ cm}'), null);
  assert.equal(texAsProse('2x + 5 = 15'), null);
  assert.equal(texAsProse('\\ce{2H2 + O2 -> 2H2O}'), null);
  assert.equal(texAsProse('\\text{Area of a square with side } 4 \\text{ cm}'), 'Area of a square with side 4 cm');
  assert.equal(texAsProse(''), null);
});
