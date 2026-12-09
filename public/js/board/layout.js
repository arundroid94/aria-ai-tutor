// Board layout engine: decides WHERE content goes so nothing overlaps. Pure — unit tested.
//
//   ┌ section title ───────────────────────────────┐
//   │ main column (x0 … x0+MAIN_W)        │ notes   │   notes column sits right of the widest
//   │   question / text / maths ('=' aligned)       │   main content in the section
//   │   diagram / table                   │         │
//   └───────────────────────────────────────────────┘
//   next section starts below (earlier work stays; the camera follows)

export const L = Object.freeze({
  x0: 0,
  MAIN_W: 720,      // max width of main-column content (text wraps, images scale to fit)
  INDENT: 48,       // maths derivations are indented under questions/text
  LHS: 150,         // room reserved left of '=' in a derivation
  NOTE_GAP: 40,     // main content → notes column
  NOTE_W: 300,      // max width of a side note
  GAP: { line: 18, block: 32, section: 96, title: 20, note: 12 },
});

export function createLayout() {
  return { y: 0, empty: true, section: null, block: null, items: [] };
}

const overlap = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

function occupy(lay, kind, box) {
  const item = { kind, ...box };
  lay.items.push(item);
  if (lay.section) {
    if (kind !== 'note') lay.section.mainRight = Math.max(lay.section.mainRight, box.x + box.w);
    lay.section.bottom = Math.max(lay.section.bottom, box.y + box.h);
  }
  return box;
}

/** Start a new section (problem/topic). Returns the title position. */
export function startSection(lay, titleH = 0) {
  if (!lay.empty) lay.y = Math.max(lay.y, lay.section?.bottom ?? lay.y) + L.GAP.section;
  lay.section = { top: lay.y, mainRight: L.x0, bottom: lay.y, notes: [] };
  lay.block = null;
  lay.empty = false;
  const pos = { x: L.x0, y: lay.y };
  if (titleH) {
    occupy(lay, 'title', { x: L.x0, y: lay.y, w: 0, h: titleH });
    lay.y += titleH + L.GAP.title;
  }
  return pos;
}

const ensureSection = (lay) => { if (!lay.section) startSection(lay); };

/** Where the next block would go (for content whose size is only known after drawing). */
export function peekBlock(lay, { indent = 0 } = {}) {
  return { x: L.x0 + indent, y: lay.y + (lay.block ? L.GAP.block - L.GAP.line : 0) };
}

/** Place a full-width block (question, text, diagram, table). Breaks the current derivation. */
export function placeBlock(lay, w, h, { indent = 0, kind = 'block' } = {}) {
  ensureSection(lay);
  if (lay.block) lay.y += L.GAP.block - L.GAP.line;
  lay.block = null;
  const box = { x: L.x0 + indent, y: lay.y, w, h };
  lay.y += h + L.GAP.line;
  return occupy(lay, kind, box);
}

/**
 * Place a maths line. `eqX` = x of the '=' centre inside the image (null if none).
 * Lines of one derivation share the '=' column; `newBlock` starts a new derivation.
 */
export function placeMath(lay, w, h, eqX, { newBlock = false } = {}) {
  ensureSection(lay);
  const startBlock = () => {
    if (lay.block) lay.y += L.GAP.block - L.GAP.line;
    const left = L.x0 + L.INDENT;
    // Reserve room left of '=' so later lines with a longer left side still align.
    lay.block = { alignX: eqX != null ? left + Math.max(eqX, L.LHS) : null, left };
  };
  if (newBlock || !lay.block) startBlock();
  let b = lay.block;
  let x = b.alignX != null && eqX != null ? b.alignX - eqX : b.left;
  if (x < L.x0) { // left side too long to align with this derivation → start a fresh one
    startBlock();
    b = lay.block;
    x = b.alignX != null && eqX != null ? b.alignX - eqX : b.left;
  }
  const box = { x, y: lay.y, w, h };
  lay.y += h + L.GAP.line;
  return occupy(lay, 'math', box);
}

/** Notes column x for the current section. */
export const notesX = (lay) => Math.max(L.x0 + L.MAIN_W, lay.section?.mainRight ?? 0) + L.NOTE_GAP;

/** Place a side note level with `target` (a box), pushed down past earlier notes. */
export function placeNote(lay, target, w, h) {
  ensureSection(lay);
  const x = notesX(lay);
  let y = target.y + target.h / 2 - h / 2;
  for (const n of lay.section.notes) if (overlap({ x, y, w, h }, n, L.GAP.note)) y = n.y + n.h + L.GAP.note;
  // Earlier notes may have been placed at a smaller x (section got wider since): re-check all.
  for (const n of lay.section.notes) if (overlap({ x, y, w, h }, n, L.GAP.note)) y = Math.max(y, n.y + n.h + L.GAP.note);
  const box = { x, y, w, h };
  lay.section.notes.push(box);
  return occupy(lay, 'note', box);
}

/** Free a placed item (erase). The space is not reflowed: content never jumps under the student. */
export function release(lay, box) {
  const i = lay.items.findIndex((it) => it.x === box.x && it.y === box.y && it.w === box.w && it.h === box.h);
  if (i >= 0) lay.items.splice(i, 1);
  if (lay.section) lay.section.notes = lay.section.notes.filter((n) => !(n.x === box.x && n.y === box.y));
}

/** Pairs of overlapping placed items (diagnostics/tests). Titles have no width and are ignored. */
export function findOverlaps(lay) {
  const out = [];
  const items = lay.items.filter((i) => i.w > 0 && i.h > 0);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) if (overlap(items[i], items[j])) out.push([items[i], items[j]]);
  }
  return out;
}

/** Scale a (w, h) to fit the main column. */
export function fitMain(w, h, maxW = L.MAIN_W) {
  if (w <= maxW) return { w, h, scale: 1 };
  const scale = maxW / w;
  return { w: Math.round(w * scale), h: Math.round(h * scale), scale };
}

/** Greedy word wrap with a width-measuring function. */
export function wrapText(text, maxW, measure) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next) > maxW) { out.push(line); line = word; } else line = next;
    }
    out.push(line);
  }
  return out.join('\n');
}
