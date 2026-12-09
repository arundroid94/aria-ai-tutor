// Cheap, local notebook-change detection from tiny grayscale frame signatures.
// No AI calls: it only decides *when* a fresh look is worthwhile. Pure — unit tested.

export const SIG_W = 32;
export const SIG_H = 24;

/** Mean absolute difference between two signatures, 0..1. */
export function signatureDiff(a, b) {
  if (!a || !b || a.length !== b.length) return 1;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / (a.length * 255);
}

/**
 * Feed signatures over time. Emits 'settled' once the page has changed meaningfully
 * relative to the last analysed baseline AND has been still for `settleMs`
 * (e.g. the student finished writing a line and moved their hand away).
 */
export class ChangeDetector {
  constructor({ motion = 0.018, change = 0.025, settleMs = 2000 } = {}) {
    this.t = { motion, change, settleMs };
    this.prev = null;
    this.baseline = null;
    this.current = null;
    this.moving = false;
    this.stillSince = null;
    this.pendingChange = false;
  }

  /** @returns {'settled' | null} */
  feed(sig, now = Date.now()) {
    this.current = sig;
    const motion = this.prev ? signatureDiff(sig, this.prev) : 0;
    this.prev = sig;

    if (motion > this.t.motion) {
      this.moving = true;
      this.stillSince = null;
      this.pendingChange = true;
      return null;
    }
    this.stillSince ??= now;
    if (this.moving && now - this.stillSince >= this.t.settleMs) this.moving = false;
    if (!this.moving && this.pendingChange) {
      this.pendingChange = false;
      if (signatureDiff(sig, this.baseline) > this.t.change) return 'settled';
    }
    return null;
  }

  /** Call when a frame was analysed, so later comparisons are against it. */
  markBaseline(sig = this.current) { this.baseline = sig; }

  /** True when the page differs from the analysed baseline, or is still moving. */
  isDirty() {
    return this.moving || !this.baseline || signatureDiff(this.current, this.baseline) > this.t.change;
  }

  reset() { this.prev = this.baseline = this.current = null; this.moving = false; this.stillSince = null; this.pendingChange = false; }
}
