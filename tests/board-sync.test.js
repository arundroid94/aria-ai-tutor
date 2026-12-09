import test from 'node:test';
import assert from 'node:assert/strict';
import { BoardSync } from '../public/js/board/board-sync.js';

const tag = (o) => `[board ${JSON.stringify(o)}]`;
const turn = (id, raw, status = 0) => ({ id, role: 'teacher', raw, status });

test('applies each tag once, as sentences arrive', () => {
  const sent = [];
  const sync = new BoardSync({ apply: (ops) => sent.push(...ops) });
  const s1 = `Here is the question. ${tag({ op: 'question', id: 'q1', text: 'Solve 2x + 5 = 15' })}`;
  sync.onTranscript([turn('a', s1)]);
  assert.deepEqual(sent.map((o) => o.op), ['question']);
  // Re-delivery of the same transcript → nothing new.
  sync.onTranscript([turn('a', s1)]);
  assert.equal(sent.length, 1);
  // Next sentence (with a tag still streaming) → only complete tags.
  const s2 = `${s1} Look at plus five. ${tag({ op: 'highlight', target: 'q1', part: '+ 5' })} Then [board {"op":"math","id":"m1","tex":"2x`;
  sync.onTranscript([turn('a', s2)]);
  assert.deepEqual(sent.map((o) => o.op), ['question', 'highlight']);
});

test('student/system turns and tag-free turns are ignored', () => {
  const sent = [];
  const sync = new BoardSync({ apply: (ops) => sent.push(...ops) });
  sync.onTranscript([{ id: 's', role: 'student', raw: tag({ op: 'clear' }) }, turn('a', 'Just talking.')]);
  assert.equal(sent.length, 0);
});

test('reused ids get a suffix and later refs in that turn follow it', () => {
  const sent = [];
  const sync = new BoardSync({ apply: (ops) => sent.push(...ops) });
  sync.onTranscript([turn('a', tag({ op: 'math', id: 'm1', tex: 'x' }))]);
  sync.onTranscript([turn('a', tag({ op: 'math', id: 'm1', tex: 'x' })), turn('b', `${tag({ op: 'math', id: 'm1', tex: 'y' })} ${tag({ op: 'box', target: 'm1' })}`)]);
  assert.equal(sent[1].id, 'm1_2');
  assert.equal(sent[2].target, 'm1_2');
  // clear forgets ids
  sync.onTranscript([turn('c', `${tag({ op: 'clear' })} ${tag({ op: 'math', id: 'm1', tex: 'z' })}`)]);
  assert.equal(sent.at(-1).id, 'm1');
});

test('compact forms are converted; bad tags skipped', () => {
  const sent = [];
  const sync = new BoardSync({ apply: (ops) => sent.push(...ops) });
  sync.onTranscript([turn('a', `${tag({ op: 'diagram', id: 'd1', flow: 'A > B' })} [board {"op": oops}] ${tag({ op: 'table', id: 't1', rows: 'a|b; c|d' })}`)]);
  assert.match(sent[0].mermaid, /flowchart LR/);
  assert.deepEqual(sent[1].rows, [['a', 'b'], ['c', 'd']]);
  assert.equal(sent.length, 2);
});

test('spoken equations without tags are written to the board (user session 3x + y = 10)', () => {
  const sent = [];
  const sync = new BoardSync({ apply: (ops) => sent.push(...ops) });
  // Turn 9 exactly as transcribed: the final step was spoken, never tagged.
  const raw = "That's exactly right! So, we have: y = 10 - 6 = 4 Well done! Just to recap, when x is 2, y equals 4.";
  sync.onTranscript([turn('t9', raw, 0)]);
  // last sentence may still be streaming → nothing yet from it, but the first complete ones are processed
  sync.onTranscript([turn('t9', raw, 1)]);
  const maths = sent.filter((o) => o.op === 'math');
  assert.deepEqual(maths.map((o) => o.tex), ['y = 10 - 6 = 4']);
  // re-delivery → no duplicates
  sync.onTranscript([turn('t9', raw, 1)]);
  assert.equal(sent.filter((o) => o.op === 'math').length, 1);
});

test('a spoken equation followed by its own tag is written once (the tag wins, ids alias)', () => {
  const sent = [];
  const sync = new BoardSync({ apply: (ops) => sent.push(...ops) });
  const raw = `So y = 10 - 6. ${tag({ op: 'math', id: 'm3', tex: 'y = 10 - 6' })} Now look. ${tag({ op: 'box', target: 'm3' })}`;
  sync.onTranscript([turn('a', raw, 1)]);
  const maths = sent.filter((o) => o.op === 'math');
  assert.equal(maths.length, 1);
  assert.equal(maths[0].id, 'm3');
  // Spoken first, tagged in a LATER turn → tag reuses the spoken line
  sync.onTranscript([turn('b', 'Then 3 × 2 = 6, right?', 1)]);
  sync.onTranscript([turn('c', `${tag({ op: 'math', id: 'm9', tex: '3 \\times 2 = 6' })} ${tag({ op: 'highlight', target: 'm9' })}`, 1)]);
  const last = sent.at(-1);
  assert.equal(last.op, 'highlight');
  assert.match(last.target, /^said\d+$/);
  assert.equal(sent.filter((o) => o.op === 'math').length, 2);
});
