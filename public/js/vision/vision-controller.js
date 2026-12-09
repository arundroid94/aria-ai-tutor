// Camera Intelligence orchestration (Phase 3): decides WHEN Aria looks at the page.
// Triggers: student's spoken request (intent), Look button / L, "Ask Aria" on a capture,
// and quiet pre-reads when the page settles after a change (auto-sync, no speech).
// Auto-sync runs only while a problem is active (ProblemTracker) — a handful of reads per problem.
// Emits: 'busy' {busy, kind}, 'observation' {observation, imageUrl, delivered, kind}, 'error' {message},
//        'problem' {active, label, reason}
import { api } from '../api.js';
import { detectVisualIntent, isLookAcknowledgement } from './intent.js';
import { ChangeDetector } from './change-detector.js';
import { ProblemTracker } from './problem-tracker.js';
import { TurnStatus, isSystemText } from '../voice/transcript-utils.js';

const SAMPLE_MS = 600;
const VOICE_COOLDOWN_MS = 6000;
const PREFETCH_MIN_GAP_MS = 12000;
const FRESH_MS = 120000;

const blobToBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

export class VisionController extends EventTarget {
  constructor({ cameraPanel, voice, autoSync = true }) {
    super();
    this.cameraPanel = cameraPanel;
    this.camera = cameraPanel.camera;
    this.voice = voice; // VoiceSession
    this.autoSync = autoSync;
    this.detector = new ChangeDetector();
    this.problem = new ProblemTracker();
    this.busy = null; // null | 'request' | 'prefetch'
    this.inflight = null;
    this.last = null; // { observation, at, imageUrl }
    this.lastPrefetchAt = 0;
    this.processedTurns = new Set();
    this.lastVoiceLookAt = 0;
    this.timer = null;

    this.camera.addEventListener('state', ({ detail }) => {
      if (detail.state === 'live') this._startSampling();
      else { this._stopSampling(); this.detector.reset(); }
    });
    if (this.camera.state === 'live') this._startSampling();
  }

  get sessionLive() { return this.voice.status === 'live' && Boolean(this.voice.agentId); }

  setAutoSync(on) { this.autoSync = on; }

  /** Inspect finished student turns for "look at my work" style requests. */
  onTranscript(turns) {
    if (!this.sessionLive) return;
    for (const t of turns) {
      if (this.processedTurns.has(t.id)) continue;
      // role 'system' = our own injected context → never a trigger (this was the feedback loop).
      if (t.role === 'student' && t.status !== TurnStatus.IN_PROGRESS) {
        this.processedTurns.add(t.id);
        if (isSystemText(t.text)) continue;
        this.lastStudentText = t.text;
        if (this.problem.onStudentText(t.text)) this._emitProblem();
        // Fast path: start reading while Aria is still acknowledging.
        if (detectVisualIntent(t.text)) this._voiceLook();
      } else if (t.role === 'teacher' && isLookAcknowledgement(t.text)) {
        // Aria decided she needs to see the page (covers phrasings our regex misses).
        this.processedTurns.add(t.id);
        this._voiceLook();
      }
    }
  }

  _voiceLook() {
    if (this.busy === 'request' || Date.now() - this.lastVoiceLookAt < VOICE_COOLDOWN_MS) return; // one look per request
    this.lastVoiceLookAt = Date.now();
    this.look({ source: 'voice', question: this.lastStudentText });
  }

  resetSession() {
    this.processedTurns.clear();
    this.lastStudentText = undefined;
    this.problem.reset();
    this._emitProblem('session ended');
  }

  /** Manually stop following the current problem (UI). */
  stopFollowing() { if (this.problem.end('stopped')) this._emitProblem(); }

  _emitProblem(reason) {
    const { active, label, endReason } = this.problem;
    this._emit('problem', { active, label, reason: reason ?? endReason });
  }

  /** Explicit request: student asked, pressed Look, or used a shortcut. */
  async look({ source = 'button', question } = {}) {
    if (this.busy === 'request') return;
    if (this.busy === 'prefetch') await this.inflight?.catch(() => {});

    if (this.camera.state !== 'live') {
      this._error('Turn on the document camera so Aria can see your page.');
      if (this.sessionLive) api.observe({ agent_id: this.voice.agentId, camera_off: true, question, source }).catch(() => {});
      return;
    }

    // Fast path: page unchanged since the last (pre)read → hand that observation to Aria instantly.
    const fresh = this.last && Date.now() - this.last.at < FRESH_MS && !this.detector.isDirty();
    if (fresh && this.sessionLive) {
      try {
        const { observation } = await api.deliverObservation({
          agent_id: this.voice.agentId, observation_id: this.last.observation.id, question, source,
        });
        this._emit('observation', { observation, imageUrl: this.last.imageUrl, delivered: true, kind: 'request', cached: true });
        if (this.problem.onObservation(observation, { explicit: true })) this._emitProblem();
        return;
      } catch { /* fall through to a fresh capture */ }
    }
    return this._analyze({ kind: 'request', source, question });
  }

  /** Analyse a gallery capture (lightbox "Ask Aria"). */
  async lookAtCapture(shot) {
    if (this.busy) await this.inflight?.catch(() => {});
    return this._analyze({ kind: 'request', source: 'capture', blob: shot.blob, imageUrl: shot.url });
  }

  // ---- internals ----
  async _analyze({ kind, source, question, blob, imageUrl }) {
    this.busy = kind;
    this._emit('busy', { busy: true, kind });
    if (kind === 'request') this.cameraPanel.setScanning(true);
    const run = (async () => {
      let shotUrl = imageUrl;
      let sig = null;
      try {
        if (!blob) {
          sig = this.camera.signature();
          const shot = await this.cameraPanel.grabFrame();
          blob = shot.blob;
          shotUrl = shot.url;
        }
        const image = await blobToBase64(blob);
        const deliver = kind === 'request' && this.sessionLive;
        const res = await api.observe({
          agent_id: this.sessionLive ? this.voice.agentId : undefined,
          image,
          mime_type: blob.type || 'image/jpeg',
          mode: deliver ? 'request' : 'prefetch',
          question,
          source: kind === 'prefetch' ? 'auto' : source,
        });
        if (sig) this.detector.markBaseline(sig);
        if (this.last?.ownsUrl) URL.revokeObjectURL(this.last.imageUrl); // gallery URLs belong to the gallery
        this.last = { observation: res.observation, at: Date.now(), imageUrl: shotUrl, ownsUrl: !imageUrl };
        this._emit('observation', { observation: res.observation, imageUrl: shotUrl, delivered: res.delivered, kind });
        if (this.sessionLive && this.problem.onObservation(res.observation, { explicit: kind === 'request' })) this._emitProblem();
      } catch (err) {
        if (!imageUrl && shotUrl) URL.revokeObjectURL(shotUrl);
        if (kind === 'request') this._error(err.message || 'Aria could not read the page.');
        else console.warn('[vision] prefetch failed', err.message);
      } finally {
        this.busy = null;
        this.cameraPanel.setScanning(false);
        this._emit('busy', { busy: false, kind });
      }
    })();
    this.inflight = run;
    return run;
  }

  _startSampling() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const sig = this.camera.signature();
      if (!sig) return;
      const event = this.detector.feed(sig);
      if (event === 'settled') this.problem.onActivity();
      if (this.problem.tick()) this._emitProblem();
      // Dial 2: pre-read only while a problem is active.
      if (event === 'settled' && this.autoSync && this.sessionLive && this.problem.active && !this.busy
        && Date.now() - this.lastPrefetchAt > PREFETCH_MIN_GAP_MS && !document.hidden) {
        this.lastPrefetchAt = Date.now();
        this._analyze({ kind: 'prefetch' });
      }
    }, SAMPLE_MS);
  }

  _stopSampling() { clearInterval(this.timer); this.timer = null; }

  _error(message) { this._emit('error', { message }); }
  _emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}
