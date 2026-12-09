// Pure camera helpers — no DOM access, unit-tested in Node (tests/camera-utils.test.js).

/** Resolution presets, highest first. `ideal` constraints let the browser pick the nearest native mode. */
export const RESOLUTION_PRESETS = Object.freeze({
  max: { label: 'Max (8MP)', width: 3264, height: 2448 }, // IPEVO V4K native 4:3 sensor mode
  hd: { label: '1080p', width: 1920, height: 1080 },
  sd: { label: '720p', width: 1280, height: 720 },
  any: { label: 'Auto', width: null, height: null },
});

export const PRESET_ORDER = ['max', 'hd', 'sd', 'any'];
export const DEFAULT_PRESET = 'max';

const IPEVO_PATTERN = /ipevo|v4k/i;

export const isIpevo = (label = '') => IPEVO_PATTERN.test(label);

/** Presets to try, starting at `key` and degrading. */
export function presetLadder(key = DEFAULT_PRESET) {
  const start = PRESET_ORDER.indexOf(key);
  return PRESET_ORDER.slice(start === -1 ? 0 : start);
}

/** Build getUserMedia constraints for a device + preset. */
export function buildConstraints(deviceId, presetKey = DEFAULT_PRESET) {
  const preset = RESOLUTION_PRESETS[presetKey] || RESOLUTION_PRESETS.any;
  const video = { frameRate: { ideal: 30 } };
  if (deviceId) video.deviceId = { exact: deviceId };
  if (preset.width) {
    video.width = { ideal: preset.width };
    video.height = { ideal: preset.height };
  }
  return { audio: false, video };
}

/** Choose a device: saved preference → IPEVO → first available. */
export function pickPreferredDevice(devices = [], savedId = null) {
  if (!devices.length) return null;
  return (
    devices.find((d) => savedId && d.deviceId === savedId) ||
    devices.find((d) => isIpevo(d.label)) ||
    devices[0]
  );
}

/** Normalise MediaDeviceInfo list into plain objects with readable labels. */
export function normaliseDevices(infos = []) {
  return infos
    .filter((d) => d.kind === 'videoinput')
    .map((d, i) => ({
      deviceId: d.deviceId,
      label: (d.label || `Camera ${i + 1}`).replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, ''),
      isIpevo: isIpevo(d.label),
    }));
}

export function formatResolution(settings = {}) {
  const { width, height, frameRate } = settings;
  if (!width || !height) return '';
  const mp = (width * height) / 1e6;
  const fps = frameRate ? ` · ${Math.round(frameRate)} fps` : '';
  return `${width}×${height}${mp >= 1 ? ` · ${mp.toFixed(1)}MP` : ''}${fps}`;
}

export function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

/** Map getUserMedia / runtime errors to user-facing copy. */
export function describeCameraError(err) {
  const name = err?.name || err?.code || 'Error';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return {
        code: 'permission',
        title: 'Camera access is blocked',
        message: 'Allow camera access from the icon in your browser’s address bar, then try again. On macOS also check System Settings → Privacy & Security → Camera.',
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        code: 'not-found',
        title: 'No camera detected',
        message: 'Connect the IPEVO V4K with a data-capable USB cable, then try again.',
      };
    case 'NotReadableError':
    case 'TrackStartError':
      return {
        code: 'busy',
        title: 'Camera is in use',
        message: 'Another app may be using it (IPEVO Visualizer, Zoom, FaceTime or another tab). Close it and try again.',
      };
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return {
        code: 'constraints',
        title: 'Camera mode not supported',
        message: 'The selected camera could not start at any supported resolution. Try another device.',
      };
    case 'SecurityError':
    case 'InsecureContext':
      return {
        code: 'insecure',
        title: 'Secure connection required',
        message: 'Open the app at http://localhost or over HTTPS to use the camera.',
      };
    case 'Unsupported':
      return {
        code: 'unsupported',
        title: 'Camera not supported',
        message: 'This browser cannot access cameras. Use the latest Chrome, Edge or Safari.',
      };
    case 'AbortError':
      return {
        code: 'aborted',
        title: 'Camera start was interrupted',
        message: 'The camera stopped while starting. Try again.',
      };
    default:
      return {
        code: 'unknown',
        title: 'Camera unavailable',
        message: err?.message || 'Something went wrong starting the camera. Try again.',
      };
  }
}

/** Errors worth retrying with a lower resolution preset. */
export const isResolutionError = (err) =>
  ['OverconstrainedError', 'ConstraintNotSatisfiedError', 'NotReadableError', 'AbortError'].includes(err?.name);
