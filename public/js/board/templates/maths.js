// Maths templates: function graphs, number lines, geometry figures. Pure — unit tested.
import { compile } from './expr.js';
import { doc, text, line, path, circle, rect, box, list, PALETTE, INK, MUTED, textW } from './svg.js';

const nums = (s) => String(s ?? '').split(/[,;]/).map((v) => Number(v.trim())).filter(Number.isFinite);
const niceStep = (span) => { const raw = span / 8; const p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) || p; };
const SUPS = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻' };
/** "x^2 - 3" → "x² − 3" for labels. */
export const prettyFn = (s) => String(s).replace(/\^\(?(-?\d+)\)?/g, (_, d) => [...d].map((c) => SUPS[c]).join('')).replace(/\*/g, '·').replace(/-/g, '−');
const fmt = (v) => (Math.abs(v) < 1e-9 ? '0' : Number.isInteger(v) ? String(v) : v.toFixed(1));

/**
 * graph { fn: "2x+1; x^2-3", x: "-5,5", y?: "-10,10", points?: "(1,3); (2,5)" }
 * parts: f1…fN (curve label), p1…pN (points), origin
 */
export function graph(op) {
  const W = 560; const H = 400; const M = { l: 44, r: 20, t: 18, b: 34 };
  const fns = list(op.fn).slice(0, 4).map((src) => ({ src, f: compile(src) }));
  if (!fns.length) throw new Error('graph: needs fn');
  let [x0, x1] = nums(op.x);
  if (!(x1 > x0)) { x0 = -5; x1 = 5; }
  const samples = fns.map(({ f }) => Array.from({ length: 241 }, (_, i) => { const x = x0 + (x1 - x0) * (i / 240); const y = f(x); return [x, Number.isFinite(y) ? y : null]; }));
  const pts = list(op.points).map((p) => nums(p.replace(/[()]/g, ''))).filter((p) => p.length === 2).slice(0, 8);
  let [y0, y1] = nums(op.y);
  if (!(y1 > y0)) {
    const ys = [...samples.flat().map((s) => s[1]).filter((v) => v !== null), ...pts.map((p) => p[1]), 0].sort((a, b) => a - b);
    y0 = ys[Math.floor(ys.length * 0.02)]; y1 = ys[Math.ceil(ys.length * 0.98) - 1];
    const pad = (y1 - y0 || 2) * 0.12; y0 -= pad; y1 += pad;
  }
  const X = (x) => M.l + ((x - x0) / (x1 - x0)) * (W - M.l - M.r);
  const Y = (y) => H - M.b - ((y - y0) / (y1 - y0)) * (H - M.t - M.b);
  const inY = (y) => y >= y0 && y <= y1;
  let body = rect(0, 0, W, H, { color: 'none', fill: '#ffffff' });
  // grid + ticks
  const sx = niceStep(x1 - x0); const sy = niceStep(y1 - y0);
  for (let v = Math.ceil(x0 / sx) * sx; v <= x1 + 1e-9; v += sx) {
    body += line(X(v), M.t, X(v), H - M.b, { color: '#e9ecef', width: 1 });
    body += text(X(v), H - M.b + 16, fmt(v), { size: 13, color: MUTED, anchor: 'middle' });
  }
  for (let v = Math.ceil(y0 / sy) * sy; v <= y1 + 1e-9; v += sy) {
    body += line(M.l, Y(v), W - M.r, Y(v), { color: '#e9ecef', width: 1 });
    body += text(M.l - 6, Y(v), fmt(v), { size: 13, color: MUTED, anchor: 'end' });
  }
  // axes
  const ax = inY(0) ? Y(0) : H - M.b;
  const ay = x0 <= 0 && x1 >= 0 ? X(0) : M.l;
  body += line(M.l, ax, W - M.r, ax, { color: INK, width: 1.8 }) + line(ay, M.t, ay, H - M.b, { color: INK, width: 1.8 });
  body += text(W - M.r - 4, ax - 12, 'x', { size: 15, italic: true, anchor: 'end' }) + text(ay + 10, M.t + 8, 'y', { size: 15, italic: true });
  const parts = { origin: box(ay - 8, ax - 8, 16, 16) };
  // curves (break where off-range or undefined)
  samples.forEach((s, k) => {
    let d = ''; let pen = false;
    for (const [x, y] of s) {
      if (y === null || !inY(y)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(y).toFixed(1)} `; pen = true;
    }
    const color = PALETTE[k % PALETTE.length];
    if (d) body += path(d, { color, width: 3 });
    // label near the right end of the visible curve
    const last = [...s].reverse().find(([, y]) => y !== null && inY(y));
    if (last) {
      const label = `y = ${prettyFn(fns[k].src)}`;
      const lx = Math.min(X(last[0]) - 6, W - M.r - textW(label, 15) - 4);
      const ly = Math.max(M.t + 10, Math.min(H - M.b - 10, Y(last[1]) - 14 - k * 18));
      body += text(lx, ly, label, { size: 15, color, weight: 700 });
      parts[`f${k + 1}`] = box(lx - 4, ly - 11, textW(label, 15) + 8, 22);
    }
  });
  pts.forEach(([px, py], i) => {
    if (!inY(py) || px < x0 || px > x1) return;
    body += circle(X(px), Y(py), 5, { color: '#c2255c', fill: '#c2255c' });
    body += text(X(px) + 8, Y(py) - 12, `(${fmt(px)}, ${fmt(py)})`, { size: 14, color: '#c2255c' });
    parts[`p${i + 1}`] = box(X(px) - 9, Y(py) - 9, 18, 18);
  });
  return { svg: doc(W, H, body), w: W, h: H, parts };
}

/**
 * numberline { min: -5, max: 5, points?: "-2, 3", shade?: "-2..3", open?: "3" }
 * parts: n<value> for every tick (n-2, n3 …), shade
 */
export function numberline(op) {
  const min = Number.isFinite(Number(op.min)) ? Number(op.min) : -5;
  let max = Number.isFinite(Number(op.max)) ? Number(op.max) : 5;
  if (max <= min) max = min + 10;
  const W = 640; const H = 120; const L = 30; const R = W - 30; const Yl = 64;
  const X = (v) => L + ((v - min) / (max - min)) * (R - L);
  const step = niceStep(max - min) < 1 && (max - min) <= 20 ? 1 : Math.max(1, niceStep(max - min));
  let body = rect(0, 0, W, H, { color: 'none', fill: '#ffffff' });
  const parts = {};
  const shade = String(op.shade || '').match(/(-?[\d.]+)\s*\.\.\s*(-?[\d.]+)/);
  if (shade) {
    const a = Number(shade[1]); const b = Number(shade[2]);
    body += line(X(a), Yl, X(b), Yl, { color: '#1971c2', width: 8 });
    parts.shade = box(X(a), Yl - 8, X(b) - X(a), 16);
  }
  body += line(L - 14, Yl, R + 14, Yl, { color: INK, width: 2 });
  body += path(`M${R + 14} ${Yl} l-10 -6 v12 z`, { fill: INK, width: 1 }) + path(`M${L - 14} ${Yl} l10 -6 v12 z`, { fill: INK, width: 1 });
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) {
    body += line(X(v), Yl - 8, X(v), Yl + 8, { color: INK, width: 2 });
    body += text(X(v), Yl + 24, fmt(v), { size: 15, anchor: 'middle', color: v === 0 ? INK : MUTED, weight: v === 0 ? 700 : 400 });
    parts[`n${fmt(v)}`] = box(X(v) - 10, Yl - 12, 20, 46);
  }
  const open = new Set(nums(op.open).map(String));
  for (const v of nums(op.points)) {
    if (v < min || v > max) continue;
    body += circle(X(v), Yl, 7, { color: '#c2255c', width: 3, fill: open.has(String(v)) ? '#ffffff' : '#c2255c' });
    body += text(X(v), Yl - 22, fmt(v), { size: 15, anchor: 'middle', color: '#c2255c', weight: 700 });
    parts[`n${fmt(v)}`] = box(X(v) - 12, Yl - 34, 24, 70);
  }
  return { svg: doc(W, H, body), w: W, h: H, parts };
}

/**
 * geometry { shape: triangle|right_triangle|rectangle|circle, labels?: "A,B,C", sides?: "5 cm, 4 cm, 3 cm", angles?: "60°, 60°, 60°" }
 * parts: vertex labels (A, B, C…), side1…sideN, angle1…angleN, (circle: centre, radius)
 */
export function geometry(op) {
  const shape = String(op.shape || 'triangle').toLowerCase();
  const W = 460; const H = 340;
  let body = rect(0, 0, W, H, { color: 'none', fill: '#ffffff' });
  const parts = {};
  const labels = list(op.labels, ',');
  const sides = list(op.sides, ',');
  const angles = list(op.angles, ',');
  if (shape === 'circle') {
    const cx = W / 2; const cy = H / 2; const r = 120;
    body += circle(cx, cy, r, { width: 2.5 }) + circle(cx, cy, 4, { fill: INK });
    body += line(cx, cy, cx + r, cy, { color: '#1971c2', width: 2.5 });
    body += text(cx - 10, cy + 18, labels[0] || 'O', { size: 18, weight: 700, anchor: 'end' });
    if (sides[0]) body += text(cx + r / 2, cy - 14, sides[0], { size: 17, color: '#1971c2', anchor: 'middle', weight: 700 });
    parts.centre = box(cx - 14, cy - 14, 28, 28);
    parts.radius = box(cx, cy - 26, r, 32);
    return { svg: doc(W, H, body), w: W, h: H, parts };
  }
  let V;
  if (shape === 'rectangle' || shape === 'square') {
    const w = shape === 'square' ? 220 : 300; const h = 220;
    const x = (W - w) / 2; const y = (H - h) / 2;
    V = [[x, y + h], [x + w, y + h], [x + w, y], [x, y]];
  } else if (shape === 'right_triangle') {
    V = [[90, 280], [370, 280], [90, 60]];
  } else {
    V = [[70, 280], [390, 280], [200, 60]];
  }
  const names = V.map((_, i) => labels[i] || 'ABCD'[i]);
  body += path(`M${V.map((p) => p.join(' ')).join(' L')} Z`, { width: 2.5, fill: '#f8f9fa' });
  if (shape === 'right_triangle') body += path(`M${V[0][0] + 22} ${V[0][1]} V${V[0][1] - 22} H${V[0][0]}`, { width: 1.8 });
  const c = [V.reduce((s, p) => s + p[0], 0) / V.length, V.reduce((s, p) => s + p[1], 0) / V.length];
  V.forEach(([x, y], i) => {
    const dx = x - c[0]; const dy = y - c[1]; const d = Math.hypot(dx, dy) || 1;
    const lx = x + (dx / d) * 22; const ly = y + (dy / d) * 22;
    body += text(lx, ly, names[i], { size: 20, weight: 700, anchor: 'middle' });
    parts[String(names[i]).replace(/[^A-Za-z0-9_-]/g, '') || `v${i + 1}`] = box(lx - 14, ly - 14, 28, 28);
    if (angles[i]) {
      const ax = x - (dx / d) * 40; const ay = y - (dy / d) * 40;
      body += text(ax, ay, angles[i], { size: 15, color: '#e8590c', anchor: 'middle', weight: 700 });
      parts[`angle${i + 1}`] = box(ax - 22, ay - 12, 44, 24);
    }
  });
  V.forEach(([x, y], i) => {
    const [x2, y2] = V[(i + 1) % V.length];
    const mx = (x + x2) / 2; const my = (y + y2) / 2;
    const dx = mx - c[0]; const dy = my - c[1]; const d = Math.hypot(dx, dy) || 1;
    if (sides[i]) {
      const lx = mx + (dx / d) * 22; const ly = my + (dy / d) * 22;
      body += text(lx, ly, sides[i], { size: 16, color: '#1971c2', anchor: 'middle', weight: 700 });
    }
    parts[`side${i + 1}`] = box(Math.min(x, x2) - 6, Math.min(y, y2) - 6, Math.abs(x2 - x) + 12, Math.abs(y2 - y) + 12);
  });
  return { svg: doc(W, H, body), w: W, h: H, parts };
}
