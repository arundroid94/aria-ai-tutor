// Tiny SVG builder for board templates (graphs, diagrams, timelines…). Pure — no DOM.
// Templates return { svg, w, h, parts } where parts are named boxes {x,y,w,h} in SVG pixels,
// so the board can highlight / circle / note "f1", "A", "Weight", "nucleus", …

export const FONT = 'Nunito, "Segoe UI", Arial, sans-serif';
export const INK = '#1e1e1e';
export const MUTED = '#5c6370';
export const PALETTE = ['#1971c2', '#e8590c', '#2f9e44', '#9c36b5', '#c2255c', '#0c8599'];

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Approximate text width (no DOM): average glyph ≈ 0.56 em. */
export const textW = (s, size) => String(s).length * size * 0.56;
const n = (v) => Math.round(v * 10) / 10;

export const text = (x, y, s, { size = 18, color = INK, anchor = 'start', weight = 400, italic = false } = {}) =>
  `<text x="${n(x)}" y="${n(y)}" font-family='${FONT}' font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${weight}"${italic ? ' font-style="italic"' : ''} dominant-baseline="middle">${esc(s)}</text>`;
export const line = (x1, y1, x2, y2, { color = INK, width = 2, dash = '' } = {}) =>
  `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${color}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linecap="round"/>`;
export const path = (d, { color = INK, width = 2, fill = 'none', dash = '' } = {}) =>
  `<path d="${d}" stroke="${color}" stroke-width="${width}" fill="${fill}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linecap="round" stroke-linejoin="round"/>`;
export const rect = (x, y, w, h, { color = INK, width = 2, fill = 'none', r = 0 } = {}) =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${r}" stroke="${color}" stroke-width="${width}" fill="${fill}"/>`;
export const circle = (cx, cy, r, { color = INK, width = 2, fill = 'none' } = {}) =>
  `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" stroke="${color}" stroke-width="${width}" fill="${fill}"/>`;
export const ellipse = (cx, cy, rx, ry, { color = INK, width = 2, fill = 'none', rot = 0 } = {}) =>
  `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}" stroke="${color}" stroke-width="${width}" fill="${fill}"${rot ? ` transform="rotate(${rot} ${n(cx)} ${n(cy)})"` : ''}/>`;

/** Straight arrow with a filled head. */
export function arrow(x1, y1, x2, y2, { color = INK, width = 2.5, head = 11 } = {}) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const hx = (t) => x2 - head * Math.cos(a + t);
  const hy = (t) => y2 - head * Math.sin(a + t);
  return line(x1, y1, x2 - (head * 0.6) * Math.cos(a), y2 - (head * 0.6) * Math.sin(a), { color, width })
    + `<path d="M${n(x2)} ${n(y2)} L${n(hx(0.45))} ${n(hy(0.45))} L${n(hx(-0.45))} ${n(hy(-0.45))} Z" fill="${color}"/>`;
}

/** Wrap content into a standalone SVG document. */
export const doc = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(w)}" height="${Math.ceil(h)}" viewBox="0 0 ${Math.ceil(w)} ${Math.ceil(h)}">${body}</svg>`;

export const box = (x, y, w, h) => ({ x, y, w, h });
export const list = (s, sep = ';') => String(s ?? '').split(sep).map((x) => x.trim()).filter(Boolean);
export const partName = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 16) || 'x';
