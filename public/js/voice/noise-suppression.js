// AI Noise Suppression (Agora extension `agora-extension-ai-denoiser`, docs: RTC → Enhance the audio
// experience → AI Noise Suppression → Web). Cleans the student's microphone before it is published,
// so Aria's speech recognition and turn detection hear the voice, not the TV, fan or keyboard.
//
//   one AIDenoiserExtension per page (registered once) → one processor per microphone track:
//   mic.pipe(processor).pipe(mic.processorDestination); processor.enable()
//
// Never blocks a lesson: unsupported browser, missing Wasm or overload → audio passes through
// (or falls back to stationary noise suppression) and the status explains why.
// Emits 'status' { status, reason? }   status: off | loading | on | light | unsupported | error

const ASSETS_PATH = '/vendor/ai-denoiser'; // Wasm files, served from node_modules (no trailing slash)
export const STRENGTHS = { soft: 'SOFT', strong: 'AGGRESSIVE' };

/** Browser support (docs: not on mobile browsers; Safari works but performs poorly → off). Pure. */
export function ainsSupport({ userAgent = '', maxTouchPoints = 0, compatible = true } = {}) {
  const ua = String(userAgent);
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) {
    return { ok: false, reason: 'Not available on mobile browsers' };
  }
  if (/Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|OPR\//.test(ua)) {
    return { ok: false, reason: 'Not supported in Safari — use Chrome or Edge' };
  }
  if (!compatible) return { ok: false, reason: 'This browser lacks AudioWorklet/WebAssembly support' };
  return { ok: true };
}

let extensionPromise = null;
/** Load + register the extension once per page. */
function loadExtension(AgoraRTC) {
  extensionPromise ??= import('/vendor/ai-denoiser.mjs').then((mod) => {
    const extension = new mod.AIDenoiserExtension({ assetsPath: ASSETS_PATH });
    const support = ainsSupport({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, compatible: extension.checkCompatibility() });
    if (!support.ok) throw Object.assign(new Error(support.reason), { unsupported: true });
    AgoraRTC.registerExtensions([extension]);
    return extension;
  }).catch((err) => { if (!err.unsupported) extensionPromise = null; throw err; });
  return extensionPromise;
}

class NoiseSuppression extends EventTarget {
  constructor() {
    super();
    this.status = 'off';
    this.reason = '';
    this.processor = null;
    this.mic = null;
    this.AgoraRTC = null;
    this.enabled = true;
    this.strength = 'soft';
  }

  _set(status, reason = '') {
    this.status = status;
    this.reason = reason;
    this.dispatchEvent(new CustomEvent('status', { detail: { status, reason } }));
  }

  /** Session start: pipe the microphone through the denoiser (only when enabled). */
  async attach(AgoraRTC, mic, { enabled = true, strength = 'soft' } = {}) {
    this.AgoraRTC = AgoraRTC;
    this.mic = mic;
    this.enabled = enabled;
    this.strength = STRENGTHS[strength] ? strength : 'soft';
    if (enabled) await this._pipe();
    else this._set('off');
  }

  async _pipe() {
    if (this.processor || !this.mic) return;
    this._set('loading');
    try {
      const mic = this.mic;
      const extension = await loadExtension(this.AgoraRTC);
      if (this.mic !== mic) { this._set('off'); return; } // session ended while it was loading
      const processor = extension.createProcessor();
      processor.on('pipeerror', (err) => {
        console.warn('[ains] pipe error — audio passes through unprocessed', err);
        this._set('error', 'Noise suppression files could not load (run npm install)');
      });
      processor.on('overload', async () => {
        // Docs: frames take too long → switch to stationary noise suppression to save CPU.
        if (this.status === 'light') return;
        try { await processor.setMode('STATIONARY_NS'); } catch { /* keep going */ }
        this._set('light', 'Device is busy — switched to light noise suppression');
      });
      mic.pipe(processor).pipe(mic.processorDestination);
      this.processor = processor;
      await processor.enable();
      // Latency LOW (~40 ms, slightly less denoising than FULL): this is a live voice conversation, and
      // every extra millisecond of mic delay adds to Aria's turn detection and response time.
      await processor.setLatency('LOW');
      // Level defaults to SOFT (docs: recommended). AGGRESSIVE removes more noise but can damage or
      // distort the voice, so it is only used when the student picks "Strong" in Settings.
      await processor.setLevel(STRENGTHS[this.strength]);
      if (this.status === 'loading') this._set('on');
    } catch (err) {
      console.warn('[ains]', err.message);
      this.processor = null;
      this._set(err.unsupported ? 'unsupported' : 'error', err.message);
    }
  }

  /** Settings switch — works during a session too. */
  async setEnabled(on) {
    this.enabled = Boolean(on);
    if (!this.mic) return this._set(this.status === 'unsupported' ? 'unsupported' : 'off', this.reason);
    if (on && !this.processor) return this._pipe();
    if (!this.processor) return undefined;
    try {
      if (on) { await this.processor.enable(); this._set('on'); } else { await this.processor.disable(); this._set('off'); }
    } catch (err) { this._set('error', err.message); }
    return undefined;
  }

  async setStrength(strength) {
    if (!STRENGTHS[strength]) return;
    this.strength = strength;
    try { await this.processor?.setLevel(STRENGTHS[strength]); } catch (err) { console.warn('[ains] level', err.message); }
  }

  /** Session end: unpipe and release the processor before the microphone track closes. */
  async detach() {
    const { processor, mic } = this;
    this.processor = null;
    this.mic = null;
    if (processor) {
      try { processor.unpipe(); } catch { /* ignore */ }
      try { mic?.unpipe(); } catch { /* ignore */ }
      try { await processor.disable(); } catch { /* ignore */ }
      try { await processor.destroy?.(); } catch { /* ignore */ }
    }
    if (this.status !== 'unsupported') this._set('off');
  }
}

/** One per page (docs: create a single AIDenoiserExtension instance). */
export const noiseSuppression = new NoiseSuppression();
