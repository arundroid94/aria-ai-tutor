// Board lab (Phase 0 spike): automated feasibility checks for the Excalidraw teaching board.
// Each check drives the sealed engine through its vanilla facade and records pass/fail + timing.
// window.__lab.runAll() returns the results as JSON (used for automated validation).
import { renderTex } from '../board/math-render.js';

window.EXCALIDRAW_ASSET_PATH = '/vendor/excalidraw/'; // self-hosted fonts (before the engine loads)

const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let board = null;

const COLORS = { highlight: '#ffec99', highlightStroke: '#f08c00', good: '#2f9e44', bad: '#e03131', accent: '#4f46e5', soft: '#e7f5ff' };

function report(name, ok, ms, details = '') {
  const r = { name, ok, ms: Math.round(ms), details };
  results.push(r);
  const li = document.createElement('li');
  li.dataset.ok = String(ok);
  li.innerHTML = `<b>${name}</b> — <span class="${ok ? 'ok' : 'bad'}">${ok ? 'pass' : 'FAIL'}</span> · ${r.ms} ms<small></small>`;
  li.querySelector('small').textContent = details;
  $('#results').appendChild(li);
  return r;
}

async function check(name, fn) {
  const t0 = performance.now();
  try {
    const details = await fn();
    return report(name, true, performance.now() - t0, details || '');
  } catch (err) {
    console.error(`[lab] ${name}`, err);
    return report(name, false, performance.now() - t0, err?.message || String(err));
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

// ---------------------------------------------------------------- checks
const CHECKS = {
  async 'T1 mount engine'() {
    if (board) return 'already mounted';
    const t0 = performance.now();
    const { mountBoard } = await import('/vendor/excalidraw/board.js');
    const loadMs = performance.now() - t0;
    board = await mountBoard($('#board'), { readOnly: true });
    window.__lab.board = board;
    return `bundle load ${Math.round(loadMs)} ms, ready ${Math.round(performance.now() - t0)} ms`;
  },

  async 'T2 shapes, labels, bound arrows (our ids)'() {
    board.clear();
    const made = board.add([
      { type: 'text', id: 'title', x: 0, y: 0, text: 'Photosynthesis', fontSize: 36 },
      { type: 'rectangle', id: 'sun', x: 0, y: 90, width: 170, height: 64, backgroundColor: '#fff3bf', fillStyle: 'solid', label: { text: 'Sunlight' } },
      { type: 'rectangle', id: 'water', x: 0, y: 180, width: 170, height: 64, backgroundColor: COLORS.soft, fillStyle: 'solid', label: { text: 'Water' } },
      { type: 'ellipse', id: 'leaf', x: 300, y: 110, width: 220, height: 120, backgroundColor: '#d3f9d8', fillStyle: 'solid', label: { text: 'Leaf\n(chloroplast)' } },
      { type: 'arrow', id: 'a1', x: 170, y: 122, width: 130, height: 30, start: { id: 'sun' }, end: { id: 'leaf' } },
      { type: 'arrow', id: 'a2', x: 170, y: 212, width: 130, height: -30, start: { id: 'water' }, end: { id: 'leaf' }, label: { text: 'roots' } },
    ]);
    const ids = new Set(made.map((e) => e.id));
    for (const id of ['title', 'sun', 'water', 'leaf', 'a1', 'a2']) assert(ids.has(id), `id ${id} not preserved`);
    assert(made.some((e) => e.containerId === 'sun'), 'label text not bound to its container');
    board.scrollTo(undefined, { animate: false });
    return `${made.length} elements; ids preserved; labels bound`;
  },

  async 'T3 update + remove by id'() {
    const up = board.update({ leaf: { strokeColor: COLORS.good, strokeWidth: 4 }, sun: { backgroundColor: COLORS.highlight } });
    assert(up.length === 2, `updated ${up.length}/2`);
    const removed = board.remove(['water']);
    assert(removed.includes('water') && removed.length >= 2, 'container + bound label not both removed');
    assert(!board.get('water'), 'water still present');
    assert(board.get('leaf'), 'leaf missing after update');
    return `updated [${up}], removed [${removed}]`;
  },

  async 'T4 maths: typeset steps, = aligned, part highlight'() {
    board.clear();
    const steps = [
      String.raw`2x \cssId{p-plus5}{+\,5} \cssId{eq}{=} 15`,
      String.raw`2x \cssId{eq}{=} 15 - 5`,
      String.raw`2x \cssId{eq}{=} 10`,
      String.raw`x \cssId{eq}{=} \frac{10}{2} = 5`,
    ];
    const ALIGN_X = 260;
    let y = 0;
    let first = null;
    const t0 = performance.now();
    for (const [i, tex] of steps.entries()) {
      const m = await renderTex(tex, { size: 40, scratch: $('#math-scratch') });
      assert(m.parts.eq, `step ${i + 1}: '=' part not located`);
      const x = ALIGN_X - (m.parts.eq.x + m.parts.eq.width / 2);
      board.addImage({ id: `s${i + 1}`, dataURL: m.dataURL, mimeType: 'image/svg+xml', x, y, width: m.width, height: m.height });
      if (i === 0) first = { m, x, y };
      y += m.height + 22;
    }
    const renderMs = performance.now() - t0;
    const p = first.m.parts['p-plus5'];
    assert(p, "'+ 5' part not located");
    board.add([{ type: 'rectangle', id: 'hl-plus5', x: first.x + p.x - 6, y: first.y + p.y - 6, width: p.width + 12, height: p.height + 12, strokeColor: COLORS.highlightStroke, backgroundColor: COLORS.highlight, fillStyle: 'solid', opacity: 45, roundness: { type: 3 } }]);
    board.add([{ type: 'text', id: 'note-plus5', x: first.x + first.m.width + 40, y: first.y + 6, text: 'subtract 5 from both sides', fontSize: 20, strokeColor: COLORS.highlightStroke }]);
    const xs = board.elements().filter((e) => /^s\d$/.test(e.id)).map((e) => e.x);
    board.scrollTo(undefined, { animate: false });
    return `4 steps typeset in ${Math.round(renderMs)} ms; '=' aligned at x=${ALIGN_X} (step x: ${xs.map(Math.round).join(', ')}); '+5' box ${Math.round(p.width)}×${Math.round(p.height)}`;
  },

  async 'T5 biology: Mermaid flowchart → native elements'() {
    board.clear();
    const t0 = performance.now();
    const made = await board.mermaid(`flowchart LR
  S[Sunlight] --> P((Photosynthesis))
  W[Water] --> P
  C[Carbon dioxide] --> P
  P --> G[Glucose]
  P --> O[Oxygen]`, { x: 0, y: 0, prefix: 'bio' });
    const ms = performance.now() - t0;
    const types = made.reduce((m, e) => ({ ...m, [e.type]: (m[e.type] || 0) + 1 }), {});
    assert(made.length >= 10, `only ${made.length} elements`);
    const node = made.find((e) => e.id === 'bio-P');
    if (node) board.update({ 'bio-P': { backgroundColor: '#d3f9d8', fillStyle: 'solid', strokeColor: COLORS.good } });
    board.scrollTo(undefined, { animate: false });
    return `${made.length} elements ${JSON.stringify(types)} in ${Math.round(ms)} ms; node id bio-P ${node ? 'addressable ✓' : 'NOT found (ids: ' + made.slice(0, 6).map((e) => e.id).join(',') + '…)'}`;
  },

  async 'T6 camera crop as the question + annotation'() {
    board.clear();
    const { canvas: page, q5, word15 } = fakeTextbookPage();
    // Stand-in for Vision AI: page-relative boxes (0–1) for "question 5" and the word "15".
    const pad = 0.012;
    const region = { x: q5.x - pad, y: q5.y - pad, w: q5.w + 2 * pad, h: q5.h + 2 * pad };
    const crop = cropToDataURL(page, region, 900);
    const sx = crop.width / (region.w * page.width);
    const toCrop = (b) => ({ x: (b.x - region.x) * page.width * sx, y: (b.y - region.y) * page.height * sx, w: b.w * page.width * sx, h: b.h * page.height * sx });
    const w = toCrop(word15);
    board.addImage({ id: 'q-crop', dataURL: crop.dataURL, mimeType: 'image/png', x: 0, y: 0, width: crop.width, height: crop.height });
    board.add([
      { type: 'text', id: 'q-label', x: 0, y: -34, text: 'Your question', fontSize: 20, strokeColor: COLORS.accent },
      { type: 'ellipse', id: 'q-circle', x: w.x - 12, y: w.y - 10, width: w.w + 24, height: w.h + 20, strokeColor: COLORS.bad, strokeWidth: 3 },
    ]);
    board.scrollTo(undefined, { animate: false });
    return `crop ${crop.width}×${crop.height}px placed instantly with an annotation`;
  },

  async 'T7 scroll / fit animation'() {
    const before = board.zoom();
    assert(board.scrollTo(['q-circle'], { animate: true, duration: 500, zoomFactor: 0.4, fit: 'viewport' }), 'scrollTo returned false');
    await sleep(700);
    const mid = board.zoom();
    board.scrollTo(undefined, { animate: true, duration: 500 });
    await sleep(700);
    return `zoom ${before.toFixed(2)} → ${mid.toFixed(2)} → ${board.zoom().toFixed(2)} (animated)`;
  },

  async 'T8 hybrid lesson: question now, steps + annotations progressively'() {
    board.clear();
    const timeline = [];
    const t0 = performance.now();
    const mark = (what) => timeline.push(`${what}@${Math.round(performance.now() - t0)}ms`);
    const q = await renderTex(String.raw`\text{Solve: } 3x \cssId{m}{-\,4} \cssId{eq}{=} 11`, { size: 40, scratch: $('#math-scratch') });
    board.addImage({ id: 'q', dataURL: q.dataURL, mimeType: 'image/svg+xml', x: 0, y: 0, width: q.width, height: q.height });
    board.scrollTo(undefined, { animate: true });
    mark('question');
    const ALIGN_X = (q.parts.eq.x + q.parts.eq.width / 2);
    let y = q.height + 40;
    const steps = [
      [String.raw`3x \cssId{eq}{=} 11 + 4`, 'add 4 to both sides'],
      [String.raw`3x \cssId{eq}{=} 15`, 'simplify'],
      [String.raw`x \cssId{eq}{=} 5`, 'divide by 3'],
    ];
    await sleep(900); // ← in the app: fired when Aria's transcript reaches this sentence
    const m = q.parts.m;
    board.add([{ type: 'rectangle', id: 'q-hl', x: m.x - 5, y: m.y - 5, width: m.width + 10, height: m.height + 10, backgroundColor: COLORS.highlight, fillStyle: 'solid', strokeColor: COLORS.highlightStroke, opacity: 45 }]);
    mark('highlight −4');
    for (const [i, [tex, note]] of steps.entries()) {
      await sleep(900);
      const r = await renderTex(tex, { size: 40, scratch: $('#math-scratch') });
      const x = ALIGN_X - (r.parts.eq.x + r.parts.eq.width / 2);
      board.addImage({ id: `h${i}`, dataURL: r.dataURL, mimeType: 'image/svg+xml', x, y, width: r.width, height: r.height });
      board.add([{ type: 'text', id: `hn${i}`, x: ALIGN_X + 200, y: y + r.height / 2 - 12, text: note, fontSize: 20, strokeColor: '#5c6370' }]);
      board.scrollTo(undefined, { animate: true, duration: 400 });
      mark(`step ${i + 1}`);
      y += r.height + 24;
    }
    const last = board.get('h2');
    board.add([{ type: 'rectangle', id: 'answer-box', x: last.x - 12, y: last.y - 10, width: last.width + 24, height: last.height + 20, strokeColor: COLORS.good, strokeWidth: 3, roundness: { type: 3 } }]);
    mark('answer boxed');
    return timeline.join(' · ');
  },
};

// ---------------------------------------------------------------- helpers
/** A synthetic "textbook page" (stands in for an IPEVO frame in this spike). */
function fakeTextbookPage() {
  const c = document.createElement('canvas');
  c.width = 1200; c.height = 900;
  const g = c.getContext('2d');
  g.fillStyle = '#fbf8f1'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#222'; g.font = 'bold 34px Georgia, serif';
  g.fillText('Exercise 4.2  Linear equations', 70, 90);
  g.font = '28px Georgia, serif';
  const lines = ['4. Solve 5y − 3 = 12 and check your answer.', '', '5. Solve for x:  2x + 5 = 15', '    Verify by substituting the value back.', '', '6. A number added to 7 gives 20. Find the number.'];
  lines.forEach((l, i) => g.fillText(l, 70, 200 + i * 62));
  // Ground truth boxes (what Vision AI would report), page-relative.
  const top5 = 200 + 2 * 62 - 30; const bottom5 = 200 + 3 * 62 + 10;
  const q5 = { x: 60 / c.width, y: top5 / c.height, w: 1080 / c.width, h: (bottom5 - top5) / c.height };
  const prefix = g.measureText('5. Solve for x:  2x + 5 = ').width;
  const w15 = g.measureText('15').width;
  const word15 = { x: (70 + prefix) / c.width, y: (200 + 2 * 62 - 24) / c.height, w: w15 / c.width, h: 30 / c.height };
  return { canvas: c, q5, word15 };
}

function cropToDataURL(canvas, r, maxW) {
  const sx = r.x * canvas.width; const sy = r.y * canvas.height;
  const sw = r.w * canvas.width; const sh = r.h * canvas.height;
  const scale = Math.min(1, maxW / sw);
  const out = document.createElement('canvas');
  out.width = Math.round(sw * scale); out.height = Math.round(sh * scale);
  out.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return { dataURL: out.toDataURL('image/png'), width: out.width, height: out.height };
}

// ---------------------------------------------------------------- wiring
async function run(name) {
  if (!board && name !== 'T1 mount engine') await check('T1 mount engine', CHECKS['T1 mount engine']);
  return check(name, CHECKS[name]);
}
async function runAll() {
  results.length = 0;
  $('#results').textContent = '';
  for (const name of Object.keys(CHECKS)) await run(name);
  const passed = results.filter((r) => r.ok).length;
  console.info(`[lab] ${passed}/${results.length} checks passed`, results);
  return { passed, total: results.length, results };
}

for (const name of Object.keys(CHECKS)) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = name.replace(/^T\d /, '');
  b.title = name;
  b.addEventListener('click', () => run(name));
  $('#test-buttons').appendChild(b);
}
$('#run-all').addEventListener('click', runAll);
$('#clear').addEventListener('click', () => board?.clear());

window.__lab = { runAll, run, results, board: null };
