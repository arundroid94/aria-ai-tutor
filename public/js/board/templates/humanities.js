// Humanities & language templates: timelines and annotated sentences. Pure — unit tested.
import { doc, text, line, circle, rect, box, list, PALETTE, INK, MUTED, textW, partName, FONT, esc } from './svg.js';

/**
 * timeline { events: "1857: First War of Independence; 1919: Jallianwala Bagh; 1947: Independence" }
 * Events are spaced evenly (labels alternate above/below so they never collide).
 * parts: e1…eN and the year/date of each (e.g. "1947")
 */
export function timeline(op) {
  const events = list(op.events).slice(0, 10).map((e) => {
    const i = e.indexOf(':');
    return i > 0 ? { when: e.slice(0, i).trim(), what: e.slice(i + 1).trim() } : { when: '', what: e };
  });
  if (!events.length) throw new Error('timeline: needs events');
  const gap = 150; const W = Math.max(560, 80 + (events.length - 1) * gap + 80); const H = 220; const Yl = 110;
  let body = rect(0, 0, W, H, { color: 'none', fill: '#ffffff' }) + line(30, Yl, W - 30, Yl, { color: INK, width: 3 });
  const parts = {};
  events.forEach((e, i) => {
    const x = 80 + i * ((W - 160) / Math.max(1, events.length - 1));
    const up = i % 2 === 0;
    const color = PALETTE[i % PALETTE.length];
    body += circle(x, Yl, 8, { color, fill: color, width: 0 });
    body += line(x, Yl + (up ? -10 : 10), x, Yl + (up ? -34 : 34), { color, width: 2 });
    const words = wrap(e.what, 18);
    const top = up ? Yl - 44 - words.length * 18 : Yl + 66;
    body += text(x, up ? Yl - 40 - words.length * 18 - 6 : Yl + 50, e.when, { size: 17, anchor: 'middle', color, weight: 800 });
    words.forEach((w, k) => { body += text(x, top + (up ? 14 : 8) + k * 18, w, { size: 14, anchor: 'middle', color: INK }); });
    const bw = Math.max(textW(e.when, 17), ...words.map((w) => textW(w, 14))) + 12;
    const by = up ? Yl - 52 - words.length * 18 - 6 : Yl + 38;
    parts[`e${i + 1}`] = box(x - bw / 2, by, bw, words.length * 18 + 30);
    if (e.when) parts[partName(e.when)] = parts[`e${i + 1}`];
  });
  return { svg: doc(W, H, body), w: W, h: H, parts };
}

const wrap = (s, max) => {
  const out = []; let cur = '';
  for (const w of String(s).split(/\s+/)) {
    if ((`${cur} ${w}`).trim().length > max && cur) { out.push(cur); cur = w; } else cur = `${cur} ${w}`.trim();
  }
  if (cur) out.push(cur);
  return out.slice(0, 3);
};

/**
 * sentence { text: "The cat sat on the mat.", marks: "The cat: subject; sat: verb; on the mat: phrase" }
 * Each marked span is underlined in its own colour with its label underneath.
 * parts: one per label (subject, verb, …) and per span text
 */
export function sentence(op) {
  const s = String(op.text || '').trim().slice(0, 140);
  if (!s) throw new Error('sentence: needs text');
  const size = 30; const ch = size * 0.56; const L = 24;
  const W = Math.max(420, L * 2 + s.length * ch); const H = 150; const Yt = 52;
  let body = rect(0, 0, W, H, { color: 'none', fill: '#ffffff' });
  const parts = {};
  const spans = []; // { at, len, label, color }
  let from = 0;
  list(op.marks).slice(0, 8).forEach((m, k) => {
    const i = m.lastIndexOf(':');
    const span = (i > 0 ? m.slice(0, i) : m).trim();
    const label = i > 0 ? m.slice(i + 1).trim() : '';
    let at = s.indexOf(span, from);
    if (at < 0) at = s.toLowerCase().indexOf(span.toLowerCase());
    if (at < 0 || spans.some((x) => at < x.at + x.len && x.at < at + span.length)) return;
    from = at + span.length;
    spans.push({ at, len: span.length, span, label, color: PALETTE[k % PALETTE.length], k });
  });
  // Draw the sentence as runs, each forced to its computed width (textLength) so underlines and
  // highlight boxes line up whatever font the image renderer picks.
  const cuts = [...new Set([0, s.length, ...spans.flatMap((x) => [x.at, x.at + x.len])])].sort((a, b) => a - b);
  for (let c = 0; c < cuts.length - 1; c++) {
    const seg = s.slice(cuts[c], cuts[c + 1]);
    if (!seg.trim()) continue;
    const lead = seg.length - seg.trimStart().length;
    const run = seg.trim();
    const x = L + (cuts[c] + lead) * ch;
    body += `<text x="${x.toFixed(1)}" y="${Yt}" font-family='${FONT}' font-size="${size}" fill="${INK}" dominant-baseline="middle" textLength="${(run.length * ch).toFixed(1)}" lengthAdjust="spacingAndGlyphs" xml:space="preserve">${esc(run)}</text>`;
  }
  for (const { at, len, span, label, color, k } of spans) {
    const x1 = L + at * ch; const x2 = L + (at + len) * ch;
    body += line(x1, Yt + 22, x2, Yt + 22, { color, width: 4 });
    if (label) body += text((x1 + x2) / 2, Yt + 46 + (k % 2) * 22, label, { size: 15, anchor: 'middle', color, weight: 700 });
    const b = box(x1 - 4, Yt - 22, x2 - x1 + 8, 80 + (k % 2) * 22);
    if (label) parts[partName(label)] = b;
    parts[partName(span)] = b;
  }
  return { svg: doc(W, H, body), w: W, h: H, parts, note: MUTED };
}
