// Camera Intelligence Layer (Phase 1): device access, preview, capture, hot-plug handling.
// Emits: 'state' {state, info}, 'devices' {devices}, 'reconnected'.
import {
  buildConstraints, describeCameraError, isResolutionError, normaliseDevices,
  pickPreferredDevice, presetLadder, DEFAULT_PRESET,
} from './camera-utils.js';

let captureSeq = 0;

export class CameraController extends EventTarget {
  /** @param {HTMLVideoElement} video */
  constructor(video, { preferredDeviceId = null, preset = DEFAULT_PRESET } = {}) {
    super();
    this.video = video;
    this.preferredDeviceId = preferredDeviceId;
    this.preset = preset;
    this.state = 'idle'; // idle | requesting | live | error | disconnected
    this.devices = [];
    this.stream = null;
    this.track = null;
    this.activeDeviceId = null;
    this.settings = null;
    this._startToken = 0;
    this._lostDeviceId = null;

    if (CameraController.isSupported()) {
      navigator.mediaDevices.addEventListener('devicechange', () => this._onDeviceChange());
    }
  }

  static isSupported() {
    return Boolean(navigator.mediaDevices?.getUserMedia && navigator.mediaDevices?.enumerateDevices);
  }

  get activeDevice() {
    return this.devices.find((d) => d.deviceId === this.activeDeviceId) || null;
  }

  async refreshDevices() {
    if (!CameraController.isSupported()) return [];
    try {
      const infos = await navigator.mediaDevices.enumerateDevices();
      this.devices = normaliseDevices(infos);
    } catch {
      this.devices = [];
    }
    this._emit('devices', { devices: this.devices });
    return this.devices;
  }

  /** Start (or switch) the camera. Resolves true when live. */
  async start({ deviceId, preset } = {}) {
    if (!window.isSecureContext) return this._fail({ name: 'SecurityError' });
    if (!CameraController.isSupported()) return this._fail({ name: 'Unsupported' });

    const token = ++this._startToken;
    if (preset) this.preset = preset;
    const targetId = deviceId ?? this.preferredDeviceId ?? pickPreferredDevice(this.devices)?.deviceId ?? null;

    this._releaseStream();
    this._setState('requesting');

    let stream = null;
    let lastError = null;
    for (const key of presetLadder(this.preset)) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(buildConstraints(targetId, key));
        break;
      } catch (err) {
        lastError = err;
        // A stale saved device id → retry once without it.
        if (err.name === 'OverconstrainedError' && err.constraint === 'deviceId' && targetId) {
          this.preferredDeviceId = null;
          return token === this._startToken ? this.start({ deviceId: null }) : false;
        }
        if (!isResolutionError(err)) break;
      }
    }

    if (token !== this._startToken) { // superseded by a newer start/stop
      stream?.getTracks().forEach((t) => t.stop());
      return false;
    }
    if (!stream) return this._fail(lastError);

    this.stream = stream;
    this.track = stream.getVideoTracks()[0];
    this.track.addEventListener('ended', this._onTrackEnded);
    this.settings = this.track.getSettings();
    this.activeDeviceId = this.settings.deviceId || targetId;
    this._lostDeviceId = null;

    this.video.srcObject = stream;
    await this._waitForFrames();
    if (token !== this._startToken) return false;

    // Labels are only exposed after permission — refresh, then prefer IPEVO if the browser defaulted elsewhere.
    await this.refreshDevices();
    if (!deviceId && !this.preferredDeviceId) {
      const preferred = pickPreferredDevice(this.devices);
      if (preferred?.isIpevo && preferred.deviceId !== this.activeDeviceId) {
        return this.start({ deviceId: preferred.deviceId });
      }
    }

    this.preferredDeviceId = this.activeDeviceId;
    this.settings = { ...this.track.getSettings(), width: this.video.videoWidth || this.settings.width, height: this.video.videoHeight || this.settings.height };
    this._setState('live', { settings: this.settings, device: this.activeDevice });
    return true;
  }

  stop() {
    this._startToken++;
    this._releaseStream();
    this._lostDeviceId = null;
    this._setState('idle');
  }

  /** Capture the current frame at full stream resolution. */
  async capture({ rotate180 = false, type = 'image/jpeg', quality = 0.92, maxSide = 0 } = {}) {
    if (this.state !== 'live') throw new Error('Camera is not live');
    const { videoWidth: vw, videoHeight: vh } = this.video;
    if (!vw || !vh) throw new Error('No video frame available yet');

    // Optional downscale (vision requests): keeps uploads small without hurting legibility.
    const scale = maxSide > 0 ? Math.min(1, maxSide / Math.max(vw, vh)) : 1;
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (rotate180) {
      ctx.translate(w, h);
      ctx.rotate(Math.PI);
    }
    ctx.drawImage(this.video, 0, 0, w, h);

    const blob = await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image encoding failed'))), type, quality));

    return {
      id: `cap-${Date.now()}-${++captureSeq}`,
      blob,
      url: URL.createObjectURL(blob),
      width: w,
      height: h,
      size: blob.size,
      type,
      createdAt: new Date(),
      deviceLabel: this.activeDevice?.label || 'Camera',
    };
  }

  /** Tiny grayscale frame signature for local change detection (no upload). */
  signature(width = 32, height = 24) {
    if (this.state !== 'live' || !this.video.videoWidth) return null;
    this._sigCanvas ??= Object.assign(document.createElement('canvas'), { width, height });
    const ctx = this._sigCtx ??= this._sigCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(this.video, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    const out = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }
    return out;
  }

  // ---- internals ----
  _onTrackEnded = () => {
    if (this.state !== 'live') return;
    this._lostDeviceId = this.activeDeviceId;
    this._releaseStream();
    this._setState('disconnected');
  };

  async _onDeviceChange() {
    await this.refreshDevices();
    const present = (id) => this.devices.some((d) => d.deviceId === id);

    if (this.state === 'live' && this.activeDeviceId && !present(this.activeDeviceId)) {
      this._onTrackEnded();
    } else if (this.state === 'disconnected' && this._lostDeviceId && present(this._lostDeviceId)) {
      const ok = await this.start({ deviceId: this._lostDeviceId });
      if (ok) this._emit('reconnected', { device: this.activeDevice });
    }
  }

  _waitForFrames() {
    const v = this.video;
    return new Promise((resolve) => {
      const done = () => resolve();
      if (v.readyState >= 2 && v.videoWidth) return done();
      v.addEventListener('loadeddata', done, { once: true });
      setTimeout(done, 4000); // never hang the UI
      v.play().catch(() => {});
    });
  }

  _releaseStream() {
    if (this.track) this.track.removeEventListener('ended', this._onTrackEnded);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.track = null;
    this.settings = null;
    if (this.video) this.video.srcObject = null;
  }

  _fail(err) {
    const info = describeCameraError(err);
    console.warn('[camera]', err?.name || err, err?.message || '');
    this._setState('error', { error: info });
    return false;
  }

  _setState(state, info = {}) {
    this.state = state;
    this._emit('state', { state, ...info });
  }

  _emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}
