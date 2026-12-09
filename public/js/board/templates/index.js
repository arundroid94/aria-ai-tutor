// Subject packs (Phase 4.4): reusable templates the AI fills with data. Each returns
// { svg, w, h, parts } — the board shows the SVG as an image and registers `parts` so Aria can
// highlight / circle / note e.g. part "f1" of a graph or "nucleus" of a cell figure.
import { graph, numberline, geometry } from './maths.js';
import { forces, circuit, figure, FIGURE_NAMES } from './science.js';
import { timeline, sentence } from './humanities.js';

export const TEMPLATES = Object.freeze({ graph, numberline, geometry, forces, circuit, figure, timeline, sentence });
export const TEMPLATE_OPS = Object.freeze(Object.keys(TEMPLATES));
export { FIGURE_NAMES };

/** Build a template op (already validated). Throws with a helpful message on bad data. */
export function buildTemplate(op) {
  const fn = TEMPLATES[op.op];
  if (!fn) throw new Error(`unknown template ${op.op}`);
  return fn(op);
}
