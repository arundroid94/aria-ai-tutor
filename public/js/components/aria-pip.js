// Aria's video (Anam) as a picture-in-picture over the main stage (board, or camera when the
// camera is the main view). Draggable; snaps to the nearest corner (remembered); minimise to a
// small round face. Tells the board which side it covers so new content isn't placed under it.
import { $, prefs } from '../ui.js';

const CORNERS = ['br', 'bl', 'tr', 'tl'];
const LABELS = { idle: 'Idle', connecting: 'Connecting', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', disconnected: 'Disconnected', ready: 'Ready' };

export function initAriaPip({ onReserve } = {}) {
  const pip = $('#aria-pip');
  const videoBox = $('#avatar-video');
  const stateLabel = $('#pip-state');
  const minBtn = $('#pip-min');
  const app = $('#app');
  let track = null;

  pip.dataset.corner = CORNERS.includes(prefs.get('pip.corner')) ? prefs.get('pip.corner') : 'br';
  pip.dataset.min = String(Boolean(prefs.get('pip.min', false)));

  const host = () => (app.dataset.focus === 'camera' ? $('#camera-panel') : $('#board-panel'));
  function mount() {
    const h = host();
    if (pip.parentElement !== h) {
      h.appendChild(pip);
      videoBox.querySelector('video')?.play?.().catch(() => {}); // moving a <video> can pause it
    }
    report();
  }

  /** Which side of the board the PiP covers (for the board's camera follow). */
  function report() {
    const onBoard = !pip.hidden && pip.parentElement?.id === 'board-panel' && pip.dataset.min !== 'true';
    onReserve?.(onBoard ? { side: pip.dataset.corner.endsWith('r') ? 'right' : 'left', width: pip.offsetWidth + 24 } : null);
  }

  function show({ expected, track: t }) {
    if (track && track !== t) { try { track.stop(); } catch { /* ignore */ } }
    track = t || null;
    pip.hidden = !expected && !track;
    pip.dataset.live = String(Boolean(track));
    if (track) track.play(videoBox, { fit: 'cover', mirror: false });
    mount();
  }

  function setState(state) {
    pip.dataset.state = state;
    stateLabel.textContent = LABELS[state] || state;
  }

  // ---- minimise / restore ----
  const setMin = (min) => { pip.dataset.min = String(min); prefs.set('pip.min', min); minBtn.setAttribute('aria-label', min ? 'Restore Aria video' : 'Minimise Aria video'); setTimeout(report, 300); };
  minBtn.addEventListener('click', (e) => { e.stopPropagation(); setMin(true); });

  // ---- drag + snap to the nearest corner (a click without moving restores when minimised) ----
  let drag = null;
  pip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.pip__btn')) return;
    const r = pip.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false, x0: e.clientX, y0: e.clientY };
    pip.setPointerCapture(e.pointerId);
  });
  pip.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
    drag.moved = true;
    pip.classList.add('is-dragging');
    const hr = pip.parentElement.getBoundingClientRect();
    const x = Math.min(Math.max(0, e.clientX - hr.left - drag.dx), hr.width - pip.offsetWidth);
    const y = Math.min(Math.max(0, e.clientY - hr.top - drag.dy), hr.height - pip.offsetHeight);
    Object.assign(pip.style, { left: `${x}px`, top: `${y}px`, right: 'auto', bottom: 'auto' });
  });
  const end = (e) => {
    if (!drag) return;
    const { moved } = drag;
    drag = null;
    pip.classList.remove('is-dragging');
    if (!moved) { if (pip.dataset.min === 'true') setMin(false); return; }
    const hr = pip.parentElement.getBoundingClientRect();
    const r = pip.getBoundingClientRect();
    const right = r.left + r.width / 2 > hr.left + hr.width / 2;
    const bottom = r.top + r.height / 2 > hr.top + hr.height / 2;
    const corner = `${bottom ? 'b' : 't'}${right ? 'r' : 'l'}`;
    Object.assign(pip.style, { left: '', top: '', right: '', bottom: '' });
    pip.dataset.corner = corner;
    prefs.set('pip.corner', corner);
    report();
    if (e?.pointerId !== undefined) try { pip.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  pip.addEventListener('pointerup', end);
  pip.addEventListener('pointercancel', end);

  // Follow the main stage when the layout focus flips (board ⇄ camera).
  new MutationObserver(mount).observe(app, { attributes: true, attributeFilter: ['data-focus'] });

  return { show, setState };
}
