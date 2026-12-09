// Shared UI helpers: DOM lookup, icons, toasts, pills, safe local preferences.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const icon = (name, cls = 'ico') =>
  `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

const escapeMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s = '') => String(s).replace(/[&<>"']/g, (c) => escapeMap[c]);

/** Update a `.pill` element. tone: neutral | success | live | warning | danger | busy */
export function setPill(el, tone, text) {
  if (!el) return;
  el.dataset.tone = tone;
  const label = el.querySelector('.pill__text');
  if (label) label.textContent = text;
  el.setAttribute('aria-label', text);
}

// ---- Toasts ----
const TOAST_ICONS = { info: 'info', success: 'check', warning: 'alert', danger: 'alert' };

export function toast({ title, text = '', tone = 'info', timeout = 4200 }) {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.dataset.tone = tone;
  el.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
  el.innerHTML = `${icon(TOAST_ICONS[tone] || 'info')}<div><p class="toast__title">${escapeHtml(title)}</p>${
    text ? `<p class="toast__text">${escapeHtml(text)}</p>` : ''}</div>`;
  host.append(el);
  while (host.children.length > 3) host.firstElementChild.remove();

  const dismiss = () => {
    el.classList.add('is-leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 400);
  };
  el.addEventListener('click', dismiss);
  if (timeout) setTimeout(dismiss, timeout);
}

// ---- Preferences (per-browser convenience only; failures are non-fatal) ----
const PREFIX = 'alc:';
export const prefs = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* ignore */ }
  },
};

/** Teaching Preferences (Settings → Teaching). The server validates; unknown values fall back to defaults. */
export const teachingPrefs = () => ({
  style: prefs.get('teach.style', 'interactive'),
  speed: prefs.get('teach.speed', 'normal'),
  language: prefs.get('teach.language', 'auto'),
});

export const isTypingTarget = (el) =>
  el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

export const formatClock = (date) =>
  date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
