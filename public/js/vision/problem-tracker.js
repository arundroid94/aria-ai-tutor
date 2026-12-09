// "Dial 2": auto-sync follows the page only while a problem is active. Pure — unit tested.
//
// Starts when: the student names/starts a problem ("I'm doing question 5"), or an explicit
//              look (voice / eye button) finds a problem on the page.
// Ends when:   the student says they're done / moving on, the exact check verifies the
//              solution, the page has been idle for IDLE_MS, or the session ends.
import { detectProblemStart, detectProblemEnd } from './intent.js';

export const IDLE_MS = 4 * 60 * 1000;

export class ProblemTracker {
  constructor({ idleMs = IDLE_MS } = {}) {
    this.idleMs = idleMs;
    this.reset();
  }

  reset() {
    this.active = false;
    this.label = null;
    this.endReason = null;
    this.lastActivityAt = 0;
  }

  /** @returns {boolean} whether the state changed */
  start(label, now = Date.now()) {
    const changed = !this.active || (label && label !== this.label && label !== 'Current problem');
    this.active = true;
    if (label && (label !== 'Current problem' || !this.label)) this.label = label;
    this.endReason = null;
    this.lastActivityAt = now;
    return changed;
  }

  end(reason) {
    if (!this.active) return false;
    this.active = false;
    this.endReason = reason;
    return true;
  }

  /** Finished student utterance. */
  onStudentText(text, now = Date.now()) {
    if (detectProblemEnd(text)) return this.end('finished');
    const s = detectProblemStart(text);
    return s ? this.start(s.label, now) : false;
  }

  /** Observation result. `explicit` = requested by the student (not an auto-sync pre-read). */
  onObservation(obs, { explicit }, now = Date.now()) {
    if (!obs) return false;
    if (obs.mathCheck?.status === 'verified_correct') return this.end('solved'); // solved → stop following
    const problem = obs.requestedQuestion
      ? `Question ${obs.requestedQuestion.number ?? ''}`.trim()
      : obs.problem;
    if (explicit && problem) return this.start(problem, now);
    if (this.active && problem && problem !== this.label) { this.label = problem; this.lastActivityAt = now; return true; }
    return false;
  }

  /** The page changed (student is writing). */
  onActivity(now = Date.now()) { if (this.active) this.lastActivityAt = now; }

  /** Periodic check for idleness. */
  tick(now = Date.now()) {
    return this.active && now - this.lastActivityAt > this.idleMs ? this.end('idle') : false;
  }
}
