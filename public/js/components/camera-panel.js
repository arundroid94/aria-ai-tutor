// Document camera panel: binds CameraController to the DOM (preview, overlays, device selects, capture).
import { $, $$, setPill, toast, prefs } from '../ui.js';
import { CameraController } from '../camera.js';
import { RESOLUTION_PRESETS, formatResolution, DEFAULT_PRESET } from '../camera-utils.js';

export function initCameraPanel({ onCapture }) {
  const panel = $('#camera-panel');
  const stage = $('#cam-stage');
  const video = $('#cam-video');
  const pill = $('#cam-pill');
  const meta = $('#cam-meta');
  const deviceName = $('#cam-device-name');
  const selects = [$('#cam-select'), $('#set-cam-select')];
  const shutter = $('#cam-capture');
  const flash = $('#cam-flash');
  const rotateBtn = $('#cam-rotate');
  const rotateSwitch = $('#set-rotate');
  const dockCam = $('#dock-camera');
  const collapseBtn = $('#cam-collapse');
  const resGroup = $('#set-resolution');

  let rotated = prefs.get('camera.rotate180', false);
  let capturing = false;

  const camera = new CameraController(video, {
    preferredDeviceId: prefs.get('camera.deviceId'),
    preset: prefs.get('camera.preset', DEFAULT_PRESET),
  });

  // ---- State rendering ----
  camera.addEventListener('state', ({ detail }) => {
    const { state } = detail;
    stage.dataset.state = state;
    shutter.disabled = state !== 'live';
    dockCam.setAttribute('aria-pressed', String(state === 'live' || state === 'requesting'));
    dockCam.setAttribute('aria-label', state === 'live' ? 'Turn camera off' : 'Turn camera on');
    dockCam.querySelector('use').setAttribute('href', state === 'live' ? '#i-video' : '#i-video-off');

    switch (state) {
      case 'requesting':
        setPill(pill, 'busy', 'Starting');
        break;
      case 'live': {
        setPill(pill, 'live', 'Live');
        meta.textContent = formatResolution(detail.settings);
        deviceName.textContent = detail.device?.label || 'Camera';
        prefs.set('camera.deviceId', camera.activeDeviceId);
        if (detail.device && !detail.device.isIpevo && camera.devices.length > 1 && !panel.dataset.hinted) {
          panel.dataset.hinted = '1';
          toast({ title: 'Using a non-IPEVO camera', text: 'Pick your document camera from the device list if needed.' });
        }
        break;
      }
      case 'error':
        setPill(pill, 'danger', 'Error');
        $('#cam-error-title').textContent = detail.error.title;
        $('#cam-error-text').textContent = detail.error.message;
        break;
      case 'disconnected':
        setPill(pill, 'warning', 'Disconnected');
        toast({ title: 'Camera disconnected', text: 'Reconnect the USB cable to resume.', tone: 'warning' });
        break;
      default:
        setPill(pill, 'neutral', 'Off');
        meta.textContent = '';
        deviceName.textContent = camera.devices.length ? 'Camera off' : 'No camera selected';
    }
  });

  camera.addEventListener('reconnected', ({ detail }) =>
    toast({ title: 'Camera reconnected', text: detail.device?.label, tone: 'success' }));

  camera.addEventListener('devices', ({ detail }) => renderDevices(detail.devices));

  function renderDevices(devices) {
    const current = camera.activeDeviceId || camera.preferredDeviceId;
    for (const select of selects) {
      select.replaceChildren();
      if (!devices.length) {
        select.append(new Option(camera.state === 'idle' ? 'Start camera to list devices' : 'No cameras found', ''));
        select.disabled = true;
        continue;
      }
      for (const d of devices) {
        const opt = new Option(d.isIpevo ? `${d.label}  · Document camera` : d.label, d.deviceId);
        opt.selected = d.deviceId === current;
        select.append(opt);
      }
      select.disabled = false;
    }
  }

  // ---- Controls ----
  const start = (opts) => camera.start(opts);
  const toggle = () => (camera.state === 'live' || camera.state === 'requesting' ? camera.stop() : start());

  for (const select of selects) {
    select.addEventListener('change', () => {
      if (!select.value) return;
      selects.forEach((s) => { s.value = select.value; });
      prefs.set('camera.deviceId', select.value);
      start({ deviceId: select.value });
    });
  }

  $$('[data-action="cam-start"]').forEach((b) => b.addEventListener('click', () => start()));
  dockCam.addEventListener('click', toggle);

  function setRotate(on) {
    rotated = on;
    prefs.set('camera.rotate180', on);
    stage.dataset.rotated = String(on);
    rotateBtn.setAttribute('aria-pressed', String(on));
    rotateSwitch.setAttribute('aria-checked', String(on));
  }
  rotateBtn.addEventListener('click', () => setRotate(!rotated));
  rotateSwitch.addEventListener('click', () => setRotate(!rotated));
  setRotate(rotated);

  // Resolution preset segmented control
  const presetKeys = Object.keys(RESOLUTION_PRESETS);
  resGroup.replaceChildren(...presetKeys.map((key) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.value = key;
    b.textContent = RESOLUTION_PRESETS[key].label;
    return b;
  }));
  const renderPreset = () =>
    resGroup.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === camera.preset)));
  resGroup.addEventListener('click', (e) => {
    const key = e.target.closest('button')?.dataset.value;
    if (!key || key === camera.preset) return;
    camera.preset = key;
    prefs.set('camera.preset', key);
    renderPreset();
    if (camera.state === 'live') start({ deviceId: camera.activeDeviceId, preset: key });
  });
  renderPreset();

  collapseBtn.addEventListener('click', () => {
    const collapsed = panel.dataset.collapsed !== 'true';
    panel.dataset.collapsed = String(collapsed);
    collapseBtn.setAttribute('aria-expanded', String(!collapsed));
    collapseBtn.dataset.tip = collapsed ? 'Show preview' : 'Minimize';
  });

  $('#set-refresh-devices').addEventListener('click', async () => {
    const list = await camera.refreshDevices();
    toast({ title: `${list.length} camera${list.length === 1 ? '' : 's'} found`, tone: list.length ? 'success' : 'warning' });
  });

  // ---- Capture ----
  async function capture() {
    if (camera.state !== 'live' || capturing) return;
    capturing = true;
    flash.classList.remove('is-firing');
    void flash.offsetWidth; // restart animation
    flash.classList.add('is-firing');
    stage.classList.add('is-capturing');
    setTimeout(() => stage.classList.remove('is-capturing'), 400);
    try {
      const shot = await camera.capture({ rotate180: rotated });
      onCapture?.(shot);
    } catch (err) {
      toast({ title: 'Capture failed', text: err.message, tone: 'danger' });
    } finally {
      capturing = false;
    }
  }
  shutter.addEventListener('click', capture);

  // ---- Boot ----
  if (!CameraController.isSupported()) {
    camera._fail({ name: window.isSecureContext ? 'Unsupported' : 'SecurityError' });
  } else {
    camera.refreshDevices().then(async (devices) => {
      // Auto-start only if permission was already granted (labels visible) — avoids a surprise prompt.
      const granted = devices.some((d) => d.label && !/^Camera \d+$/.test(d.label));
      let permitted = granted;
      try {
        const status = await navigator.permissions?.query({ name: 'camera' });
        permitted = permitted || status?.state === 'granted';
      } catch { /* Firefox/Safari may not support 'camera' permission query */ }
      if (permitted && devices.length) start();
      else deviceName.textContent = 'Camera off';
    });
  }

  /** Frame for vision (rotation applied, downscaled). Shows the scan overlay while in use. */
  const grabFrame = () => camera.capture({ rotate180: rotated, maxSide: 1600, quality: 0.85 });
  const setScanning = (on) => { stage.classList.toggle('is-scanning', on); };

  return { camera, capture, toggle, grabFrame, setScanning };
}
