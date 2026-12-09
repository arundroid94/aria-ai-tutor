// Human-tutor handoff, browser side. Flow:
//   student asks for a human → (Aria asks "Shall I call a tutor?") + a Yes/No card → student agrees
//   (button or voice) → POST /api/handover/start → poll status → show the outcome.
// The lesson keeps running the whole time; nothing here touches the voice session.
import { api } from '../api.js';
import { studentId } from '../memory/recorder.js';
import { isSystemText } from '../voice/transcript-utils.js';
import { detectHandoverRequest, detectConsent, detectDecline } from './intent.js';

const POLL_MS = 1500;
const MAX_WAIT_MS = 180000;

/** States: idle → asking → running → done. Events: 'state' { state, view?, message? }. */
export class HandoverController extends EventTarget {
  constructor({ voice, isAvailable, settleMs = 900 }) {
    super();
    this.voice = voice; // VoiceSession
    this.isAvailable = isAvailable; // () => boolean (server has the PSTN handoff configured)
    this.settleMs = settleMs;
    this.state = 'idle';
    this.processed = new Set(); // "turnId:text" already judged
    this.pending = new Map(); // turnId → { text, timer } waiting for the text to settle
    this.timer = null;
  }

  get sessionLive() { return this.voice.status === 'live' && Boolean(this.voice.agentId); }

  _set(state, extra = {}) {
    this.state = state;
    if (state === 'done' || state === 'idle') this._restoreMic(); // the answer is in (or we gave up): microphone back on
    this.dispatchEvent(new CustomEvent('state', { detail: { state, ...extra } }));
  }

  /**
   * Student speech reaches the browser in growing pieces ("Ari" → "Aria, can…"), so a turn is only judged
   * once its text has stopped changing for `settleMs`. A request opens the card; yes/no answers it.
   */
  onTranscript(turns) {
    for (const t of turns) {
      if (t.role !== 'student' || !t.text || isSystemText(t.text)) continue;
      const seen = this.pending.get(t.id);
      if (seen?.text === t.text) continue; // no change since the last update
      clearTimeout(seen?.timer);
      const entry = { text: t.text };
      entry.timer = setTimeout(() => this._judge(t.id, t.text), this.settleMs);
      this.pending.set(t.id, entry);
    }
  }

  _judge(id, text) {
    this.pending.delete(id);
    const key = `${id}:${text}`;
    if (this.processed.has(key)) return;
    this.processed.add(key);
    const live = this.sessionLive;
    const available = this.isAvailable();
    // Diagnostics (browser console): why a turn did or did not open the handoff card.
    console.info(`[handover] student said — state=${this.state} live=${live} available=${available} request=${detectHandoverRequest(text)} yes=${detectConsent(text)} no=${detectDecline(text)} :: ${String(text).slice(0, 100)}`);
    if (!live || !available) return;
    if (this.state === 'asking') {
      if (detectConsent(text)) this.confirm();
      else if (detectDecline(text)) this.cancel();
    } else if (this.state === 'idle' || this.state === 'done') {
      if (detectHandoverRequest(text)) this._set('asking');
    }
  }

  /** The student agreed: place the call. */
  async confirm() {
    if (this.state !== 'asking' || !this.sessionLive) return;
    this._set('running', { view: { state: 'summarizing', message: 'Preparing a summary for the tutor…', done: false } });
    await this._muteMic();
    try {
      const v = await api.handoverStart({ agentId: this.voice.agentId, studentId: studentId() });
      this._follow(v);
    } catch (err) {
      this._set('done', { view: { state: 'failed', done: true, message: err.message || 'Couldn’t start the tutor call.' } });
    }
  }

  cancel() {
    if (this.state === 'asking') this._set('idle');
  }

  dismiss() {
    if (this.state === 'done') this._set('idle');
  }

  /** Cancel the call while it is running: the server hangs up, and we carry on straight away. */
  async cancelCall() {
    if (this.state !== 'running' || !this.handoverId || this.cancelling) return;
    this.cancelling = true;
    try {
      this._follow(await api.handoverCancel({ id: this.handoverId, agentId: this.voice.agentId }));
    } catch { /* the polling below still ends the wait */ } finally { this.cancelling = false; }
  }

  /** While a tutor is being called the student's microphone is muted (the toolbar icon follows). */
  async _muteMic() {
    if (!this.voice.micEnabled) return; // already muted by the student: leave it as it is
    try { await this.voice.setMicEnabled(false); this.mutedByUs = true; } catch { /* keep going without muting */ }
  }

  _restoreMic() {
    if (!this.mutedByUs) return;
    this.mutedByUs = false;
    if (this.voice.status === 'live' && !this.voice.micEnabled) this.voice.setMicEnabled(true).catch(() => {});
  }

  _follow(first) {
    clearTimeout(this.timer);
    this.handoverId = first.id;
    const agentId = this.voice.agentId;
    const started = Date.now();
    let view = first;
    let failures = 0;
    const fail = () => this._set('done', { view: { state: 'failed', done: true, message: 'Couldn’t reach a tutor right now.' } });
    const tick = async () => {
      if (view.state === 'cancelled') return this._set('idle'); // cancelled: no card, Aria says "no problem"
      this._set(view.done ? 'done' : 'running', { view });
      if (view.done) return;
      if (Date.now() - started > MAX_WAIT_MS || !this.voice.agentId) return fail();
      this.timer = setTimeout(async () => {
        try { view = await api.handoverStatus({ id: first.id, agentId }); failures = 0; } catch { if (++failures >= 5) return fail(); }
        tick();
      }, POLL_MS);
    };
    tick();
  }

  resetSession() {
    clearTimeout(this.timer);
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    this.processed.clear();
    if (this.state !== 'idle') this._set('idle');
  }
}
