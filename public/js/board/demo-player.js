// Plays a demo lesson on the TeachingBoard. Without voice (Phase 1) each step's narration is
// shown as a caption and paced by an estimated speaking time (~2.6 words/s). Phase 2 replaces
// the timer with Aria's real speech: the step's ops fire when she starts saying that sentence.
// Emits 'step' { index, total, say }, 'end' { completed }.

const WORDS_PER_SEC = 2.6;
const MIN_MS = 1600;

export class DemoPlayer extends EventTarget {
  constructor(board) {
    super();
    this.board = board;
    this.run = null;
  }

  get playing() { return Boolean(this.run); }

  async play(lesson) {
    this.stop();
    const run = { cancelled: false };
    this.run = run;
    const total = lesson.steps.length;
    let completed = false;
    try {
      for (const [index, step] of lesson.steps.entries()) {
        if (run.cancelled) break;
        this.dispatchEvent(new CustomEvent('step', { detail: { index, total, say: step.say, lesson } }));
        const speakMs = Math.max(MIN_MS, (step.say.split(/\s+/).length / WORDS_PER_SEC) * 1000);
        const started = performance.now();
        const res = await this.board.apply(step.ops);
        if (res.rejected.length) console.warn('[demo] step', index + 1, 'rejected', res.rejected);
        await this._wait(run, Math.max(0, speakMs - (performance.now() - started)));
      }
      completed = !run.cancelled;
    } finally {
      if (this.run === run) this.run = null;
      this.dispatchEvent(new CustomEvent('end', { detail: { completed, lesson } }));
    }
  }

  stop() {
    if (this.run) this.run.cancelled = true;
    this.run = null;
  }

  _wait(run, ms) {
    return new Promise((resolve) => {
      const t0 = performance.now();
      (function tick() {
        if (run.cancelled || performance.now() - t0 >= ms) resolve();
        else setTimeout(tick, 100);
      }());
    });
  }
}
