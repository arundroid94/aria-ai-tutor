// Science templates: free-body diagrams, series circuits, labelled cell figures. Pure — unit tested.
import { doc, text, line, rect, circle, ellipse, path, arrow, box, list, partName, PALETTE, INK, MUTED, textW } from './svg.js';

const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0], 'up-right': [0.71, -0.71], 'up-left': [-0.71, -0.71], 'down-right': [0.71, 0.71], 'down-left': [-0.71, 0.71] };

/**
 * forces { body?: "Box", forces: "Weight: down: 20 N; Normal: up; Push: right: 10 N" }
 * parts: body + one per force (by name, e.g. weight, normal, push)
 */
export function forces(op) {
  const W = 600; const H = 420; const cx = W / 2; const cy = H / 2; const bw = 120; const bh = 90;
  let body = rect(0, 0, W, H, { color: 'none', fill: '#ffffff' });
  body += line(40, cy + bh / 2, W - 40, cy + bh / 2, { color: MUTED, width: 2, dash: '' });
  body += rect(cx - bw / 2, cy - bh / 2, bw, bh, { width: 2.5, fill: '#e7f5ff', r: 6 });
  body += text(cx, cy, op.body || 'Body', { size: 17, anchor: 'middle', weight: 700 });
  const parts = { body: box(cx - bw / 2, cy - bh / 2, bw, bh) };
  list(op.forces).slice(0, 6).forEach((f, k) => {
    const [name, dirRaw = 'right', mag = ''] = f.split(':').map((s) => s.trim());
    const dir = DIRS[dirRaw.toLowerCase().replace(/\s+/g, '-')] || DIRS.right;
    const sx = cx + dir[0] * (bw / 2); const sy = cy + dir[1] * (bh / 2);
    const len = 110;
    const ex = sx + dir[0] * len; const ey = sy + dir[1] * len;
    const color = PALETTE[k % PALETTE.length];
    body += arrow(sx, sy, ex, ey, { color, width: 3.5, head: 14 });
    const label = mag ? `${name} (${mag})` : name;
    const tw = textW(label, 16);
    let lx; let ly; let anchor;
    if (Math.abs(dir[0]) > 0.1 && Math.abs(dir[1]) < 0.1) { // horizontal: label above the arrow's middle
      lx = (sx + ex) / 2; ly = sy - 18; anchor = 'middle';
    } else { // vertical / diagonal: beside the tip
      lx = ex + 12; ly = ey + dir[1] * 14; anchor = 'start';
    }
    body += text(lx, ly, label, { size: 16, color, weight: 700, anchor });
    const tx = anchor === 'middle' ? lx - tw / 2 : lx;
    const x1 = Math.min(sx, ex, tx) - 6; const y1 = Math.min(sy, ey, ly - 11) - 6;
    parts[partName(name)] = box(x1, y1, Math.max(sx, ex, tx + tw) + 6 - x1, Math.max(sy, ey, ly + 11) + 6 - y1);
  });
  return { svg: doc(W, H, body), w: W, h: H, parts };
}

const SYMBOLS = {
  battery: (x, y) => line(x - 6, y - 18, x - 6, y + 18, { width: 3 }) + line(x + 6, y - 10, x + 6, y + 10, { width: 5 }),
  cell: (x, y) => SYMBOLS.battery(x, y),
  bulb: (x, y) => circle(x, y, 16, { width: 2.5, fill: '#fff9db' }) + line(x - 11, y - 11, x + 11, y + 11, { width: 2 }) + line(x - 11, y + 11, x + 11, y - 11, { width: 2 }),
  lamp: (x, y) => SYMBOLS.bulb(x, y),
  resistor: (x, y) => rect(x - 26, y - 10, 52, 20, { width: 2.5, fill: '#ffffff' }),
  switch: (x, y) => circle(x - 18, y, 3.5, { fill: INK }) + circle(x + 18, y, 3.5, { fill: INK }) + line(x - 18, y, x + 14, y - 16, { width: 2.5 }),
  ammeter: (x, y) => circle(x, y, 16, { width: 2.5, fill: '#ffffff' }) + text(x, y + 1, 'A', { size: 16, anchor: 'middle', weight: 700 }),
  voltmeter: (x, y) => circle(x, y, 16, { width: 2.5, fill: '#ffffff' }) + text(x, y + 1, 'V', { size: 16, anchor: 'middle', weight: 700 }),
};

/**
 * circuit { parts: "battery; switch; bulb; resistor" } — a series loop, components spaced on it.
 * parts: one per component name (battery, bulb, …; repeats get 2, 3 …)
 */
export function circuit(op) {
  const comps = list(op.parts || op.components).slice(0, 6).map((c) => c.toLowerCase());
  if (!comps.length) throw new Error('circuit: needs parts');
  const W = 620; const H = 320; const L = 130; const R = W - 130; const T = 70; const B = H - 70;
  // positions around the loop: top edge first, then right, bottom, left
  const slots = [[(L + R) / 2, T], [R, (T + B) / 2], [(L + R) / 2, B], [L, (T + B) / 2], [L + (R - L) * 0.25, T], [L + (R - L) * 0.75, B]];
  const order = comps.length <= 4 ? [0, 1, 2, 3] : [4, 0, 1, 2, 3, 5];
  let wires = rect(L, T, R - L, B - T, { width: 2.5 });
  let symbols = '';
  const parts = {};
  const seen = {};
  comps.forEach((c, i) => {
    const [x, y] = slots[order[i]];
    const vertical = x === L || x === R;
    const draw = SYMBOLS[c] || ((sx, sy) => rect(sx - 24, sy - 12, 48, 24, { width: 2.5, fill: '#ffffff' }));
    // gap in the wire under the symbol
    symbols += vertical ? rect(x - 6, y - 30, 12, 60, { color: 'none', fill: '#ffffff' }) : rect(x - 32, y - 6, 64, 12, { color: 'none', fill: '#ffffff' });
    symbols += vertical ? `<g transform="rotate(90 ${x} ${y})">${draw(x, y)}</g>` : draw(x, y);
    const label = c.replace(/^\w/, (m) => m.toUpperCase());
    const lx = vertical ? (x === L ? x - 26 : x + 26) : x;
    const ly = vertical ? y : (y === T ? y - 32 : y + 34);
    symbols += text(lx, ly, label, { size: 15, anchor: vertical ? (x === L ? 'end' : 'start') : 'middle', color: MUTED, weight: 700 });
    seen[c] = (seen[c] || 0) + 1;
    parts[partName(seen[c] > 1 ? `${c}${seen[c]}` : c)] = box(x - 34, y - 34, 68, 68);
  });
  wires = rect(0, 0, W, H, { color: 'none', fill: '#ffffff' }) + wires;
  return { svg: doc(W, H, wires + symbols), w: W, h: H, parts };
}

// Schematic cell figures with named anchor points for labels.
const FIGURES = {
  animal_cell: {
    w: 360, h: 260,
    draw: () => ellipse(180, 130, 160, 110, { width: 3, fill: '#fff4e6' })
      + circle(170, 128, 44, { width: 2.5, fill: '#e5dbff' }) + circle(180, 120, 12, { width: 0, fill: '#9775fa' })
      + ellipse(85, 90, 26, 12, { width: 2, fill: '#ffd8a8', rot: -20 }) + ellipse(260, 175, 26, 12, { width: 2, fill: '#ffd8a8', rot: 15 })
      + ellipse(255, 80, 20, 10, { width: 2, fill: '#ffd8a8', rot: 30 })
      + [[110, 180], [130, 195], [230, 120], [285, 130], [95, 140]].map(([x, y]) => circle(x, y, 3, { width: 0, fill: '#495057' })).join(''),
    anchors: {
      cell_membrane: [180, 20], membrane: [180, 20], nucleus: [170, 160], nucleolus: [180, 120], cytoplasm: [110, 150],
      mitochondria: [85, 90], mitochondrion: [85, 90], ribosomes: [285, 130], ribosome: [285, 130],
    },
  },
  plant_cell: {
    w: 380, h: 260,
    draw: () => rect(20, 20, 340, 220, { width: 4, fill: '#d3f9d8', r: 14 }) + rect(32, 32, 316, 196, { width: 2, fill: '#ebfbee', r: 10 })
      + rect(150, 60, 170, 140, { width: 2, fill: '#d0ebff', r: 30 })
      + circle(95, 95, 32, { width: 2.5, fill: '#e5dbff' }) + circle(100, 90, 9, { width: 0, fill: '#9775fa' })
      + [[80, 180], [120, 200], [300, 215]].map(([x, y]) => ellipse(x, y, 18, 9, { width: 2, fill: '#69db7c' })).join(''),
    anchors: {
      cell_wall: [190, 20], wall: [190, 20], cell_membrane: [190, 32], membrane: [190, 32], vacuole: [235, 130],
      nucleus: [95, 120], nucleolus: [100, 90], chloroplasts: [80, 180], chloroplast: [80, 180], cytoplasm: [110, 150],
    },
  },
};

/**
 * figure { name: "animal_cell" | "plant_cell", labels: "nucleus; cell membrane; mitochondria" }
 * Labels are placed left/right of the figure with leader lines. parts: one per label.
 */
export function figure(op) {
  const fig = FIGURES[partName(op.name)];
  if (!fig) throw new Error(`figure: unknown "${op.name}" (available: ${Object.keys(FIGURES).join(', ')})`);
  const labels = list(op.labels).slice(0, 8);
  const gutter = 170;
  const W = fig.w + gutter * 2; const H = Math.max(fig.h + 40, labels.length * 20 + 60);
  const ox = gutter; const oy = (H - fig.h) / 2;
  let body = rect(0, 0, W, H, { color: 'none', fill: '#ffffff' }) + `<g transform="translate(${ox} ${oy})">${fig.draw()}</g>`;
  const parts = {};
  const left = []; const right = [];
  for (const lab of labels) {
    const a = fig.anchors[partName(lab)];
    if (!a) continue;
    (a[0] < fig.w / 2 ? left : right).push({ lab, a });
  }
  const place = (items, side) => {
    items.sort((p, q) => p.a[1] - q.a[1]);
    items.forEach(({ lab, a }, i) => {
      const ly = oy + ((i + 1) * fig.h) / (items.length + 1);
      const lx = side === 'left' ? ox - 20 : ox + fig.w + 20;
      const ax = ox + a[0]; const ay = oy + a[1];
      body += line(lx + (side === 'left' ? 4 : -4), ly, ax, ay, { color: MUTED, width: 1.5 }) + circle(ax, ay, 3, { width: 0, fill: INK });
      body += text(lx, ly, lab, { size: 16, anchor: side === 'left' ? 'end' : 'start', weight: 700 });
      const tw = textW(lab, 16);
      parts[partName(lab)] = box(side === 'left' ? lx - tw - 4 : lx - 4, ly - 12, tw + 8, 24);
    });
  };
  place(left, 'left');
  place(right, 'right');
  return { svg: doc(W, H, body), w: W, h: H, parts };
}

export const FIGURE_NAMES = Object.keys(FIGURES);
