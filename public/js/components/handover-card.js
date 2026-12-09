// Human-tutor handoff pop-up. One centred card over a softly blurred backdrop that changes in place:
//   consent → waiting (animated rings, progress steps, timer, "microphone muted") → outcome.
// The microphone is muted meanwhile (HandoverController), so this is the one thing to look at.
const ICONS = {
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.8a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  'phone-off': '<path d="M10.7 13.3a16 16 0 0 0 3.4 2.6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.4 19.4 0 0 1-3.3-2.7m-2.7-3.3A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9"/><path d="M23 1 1 23"/>',
  check: '<path class="draw" pathLength="1" d="M20 6 9 17l-5-5"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path class="draw" pathLength="1" d="M12 6v6l4 2"/>',
  'mic-off': '<path d="M1 1l22 22"/><path d="M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V4a3 3 0 0 0-5.9-.6"/><path d="M17 16.9A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.1 1.2M12 19v4M8 23h8"/>',
};

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null) n.append(kid);
  return n;
};

/** Inline SVG icon (static markup from ICONS above). */
const icon = (name, cls = '') => {
  const s = el('span', { class: `hv-ico ${cls}`.trim(), 'aria-hidden': 'true' });
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return s;
};

const STEPS = [
  ['summarizing', 'Preparing a summary of your lesson'],
  ['calling', 'Calling the tutor'],
  ['briefing', 'Briefing the tutor and waiting for the answer'],
];

const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** @param {{onConfirm: () => void, onCancel: () => void, onCancelCall: () => void, onDismiss: () => void}} handlers */
export function initHandoverCard({ onConfirm, onCancel, onCancelCall, onDismiss }) {
  const backdrop = el('div', { class: 'handover-backdrop', hidden: '' });
  const root = el('div', { class: 'handover', id: 'handover-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'handover-title', hidden: '' });
  document.body.append(backdrop, root);

  let shown = null; // state currently drawn, so polling updates don't restart the animations
  let stepsEl = null;
  let timerEl = null;
  let timerId = null;
  let startedAt = 0;
  let onEscape = null;

  const stopTimer = () => { clearInterval(timerId); timerId = null; };

  const setSteps = (current) => {
    if (!stepsEl) return;
    const at = Math.max(0, STEPS.findIndex(([s]) => s === current));
    [...stepsEl.children].forEach((li, i) => {
      li.classList.toggle('is-done', i < at);
      li.classList.toggle('is-active', i === at);
    });
  };

  const title = (text) => el('h2', { class: 'handover__title', id: 'handover-title' }, text);
  const text = (t) => el('p', { class: 'handover__text' }, t);

  function drawConsent() {
    stopTimer();
    const primary = el('button', { type: 'button', class: 'btn btn--primary', onclick: onConfirm }, 'Call a tutor');
    root.replaceChildren(
      el('div', { class: 'handover__hero is-pulse' }, icon('phone')),
      title('Talk to a human tutor?'),
      text('I’ll call a tutor now and share a short summary of your lesson, so you won’t need to explain it again. Your microphone will be muted until they answer.'),
      el('div', { class: 'handover__actions' }, primary, el('button', { type: 'button', class: 'btn', onclick: onCancel }, 'Not now')));
    onEscape = onCancel;
    primary.focus({ preventScroll: true });
  }

  function drawWaiting() {
    startedAt = Date.now();
    stepsEl = el('ol', { class: 'handover__steps' }, ...STEPS.map(([, label]) => el('li', { class: 'handover__step' }, el('span', { class: 'handover__dot', 'aria-hidden': 'true' }), label)));
    timerEl = el('span', { class: 'handover__timer' }, '0:00');
    root.replaceChildren(
      el('div', { class: 'handover__hero is-ringing' }, el('span', { class: 'handover__wave' }), el('span', { class: 'handover__wave' }), el('span', { class: 'handover__wave' }), icon('phone', 'is-shake')),
      title('Contacting a tutor'),
      text('Please wait for a response.'),
      el('div', { class: 'handover__meta' },
        el('span', { class: 'handover__chip' }, icon('mic-off'), 'Microphone muted'),
        el('span', { class: 'handover__chip handover__chip--time' }, timerEl)),
      stepsEl,
      el('div', { class: 'handover__actions' }, el('button', { type: 'button', class: 'btn', onclick: onCancelCall }, 'Cancel')));
    stopTimer();
    timerId = setInterval(() => { if (timerEl) timerEl.textContent = clock(Date.now() - startedAt); }, 1000);
    onEscape = null; // Cancel is a button: Escape should not hang up by accident
  }

  function drawOutcome(view) {
    stopTimer();
    const kind = view?.outcome === 'now' ? 'now' : view?.outcome === 'later' ? 'later' : 'none';
    const body = [
      el('div', { class: `handover__hero handover__hero--${kind}` }, el('span', { class: 'handover__wave handover__wave--once' }), icon(kind === 'now' ? 'check' : kind === 'later' ? 'clock' : 'phone-off', 'is-draw')),
      title('Tutor update'),
      text(view?.message || ''),
    ];
    if (view?.link) body.push(el('p', { class: 'handover__link' }, el('span', { class: 'handover__tag' }, 'Demo link'), el('code', {}, view.link)));
    const ok = el('button', { type: 'button', class: 'btn btn--primary', onclick: onDismiss }, 'Got it');
    body.push(el('div', { class: 'handover__actions' }, ok));
    root.replaceChildren(...body);
    onEscape = onDismiss;
    ok.focus({ preventScroll: true });
  }

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !root.hidden && onEscape) onEscape(); });

  function render({ state, view }) {
    const open = state !== 'idle';
    root.hidden = !open;
    backdrop.hidden = !open;
    if (!open) { stopTimer(); root.replaceChildren(); shown = null; return; }
    root.dataset.state = state;
    if (state === 'running') {
      if (shown !== 'running') drawWaiting(); // a status poll only moves the steps; the animation keeps running
      setSteps(view?.state);
    } else if (state === 'asking') {
      if (shown !== 'asking') drawConsent();
    } else {
      drawOutcome(view);
    }
    shown = state;
  }

  return { render };
}
