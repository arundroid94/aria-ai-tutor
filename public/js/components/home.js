// Home (landing) view: hero with Aria, "welcome back" strip for returning students, capability
// cards and a ready check. Start buttons call onStart(intent) inside the click, so the browser's
// audio/mic permission stays tied to that gesture (the studio is the same page — no navigation).
import { $, $$, prefs } from '../ui.js';
import { api } from '../api.js';
import { studentId } from '../memory/recorder.js';
import { streakDays, whenText } from '../memory/progress-utils.js';
import { weakTarget } from '../memory/practice-target.js';
import { ainsSupport } from '../voice/noise-suppression.js';

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
};

export function initHome({ onStart }) {
  const root = $('#home');
  const welcome = $('#home-welcome');

  // ---- Class picker (kept in sync with Settings → Class) ----
  const grade = $('#home-grade');
  grade.replaceChildren(...Array.from({ length: 12 }, (_, i) => new Option(`Class ${i + 1}`, String(i + 1))));
  const syncGrade = () => { grade.value = String(prefs.get('student.grade', 8)); };
  grade.addEventListener('change', () => {
    prefs.set('student.grade', Number(grade.value));
    const settingsGrade = $('#set-grade');
    if (settingsGrade) { settingsGrade.value = grade.value; settingsGrade.dispatchEvent(new Event('change')); }
  });
  $('#set-grade')?.addEventListener('change', syncGrade);
  syncGrade();

  // ---- Start buttons (static + the welcome strip's) ----
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-start]');
    if (b) onStart(b.dataset.start);
  });

  // ---- Welcome back (only with learning history) ----
  async function renderWelcome() {
    let data;
    try { data = await api.memoryOverview(studentId()); } catch { welcome.hidden = true; return; }
    const { profile, sessions = [] } = data || {};
    if (!profile?.last) { welcome.hidden = true; return; }
    const last = profile.last.topics?.[0];
    const topic = last ? (last.topic || last.subject) : 'your last lesson';
    const weak = weakTarget(profile);
    const streak = streakDays(sessions.map((s) => s.startedAt));
    const meta = [
      `${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'}`,
      streak ? `${streak}-day streak` : null,
      weak ? `weak spot: ${weak.skill}` : null,
    ].filter(Boolean).join(' · ');
    welcome.replaceChildren(
      h('span', { class: 'home__welcome-icon' }, svgIcon('book')),
      h('div', { class: 'home__welcome-text' },
        h('p', { class: 'home__welcome-title' }, `Welcome back · last time (${whenText(sessions[0]?.startedAt).toLowerCase()}): ${topic}`),
        h('p', { class: 'home__welcome-meta' }, meta)),
      h('div', { class: 'home__welcome-actions' },
        h('button', { class: 'btn btn--primary btn--sm', type: 'button', 'data-start': 'continue' }, 'Continue'),
        weak ? h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'data-start': 'practice', title: weak.skill }, 'Practise weak spot') : null),
    );
    welcome.hidden = false;
  }

  // ---- Ready check ----
  const setReady = (id, state, text) => {
    const el = $(`#${id}`);
    el.dataset.state = state; // ok | warn | off | wait
    el.querySelector('.ready__text').textContent = text;
  };

  async function checkMic() {
    let state = 'prompt';
    try { state = (await navigator.permissions.query({ name: 'microphone' })).state; } catch { /* Safari/Firefox */ }
    if (state === 'granted') setReady('ready-mic', 'ok', 'Microphone ready');
    else if (state === 'denied') setReady('ready-mic', 'warn', 'Microphone blocked — allow it in the browser');
    else setReady('ready-mic', 'off', 'Microphone: allow when asked');
    $('#ready-mic-test').hidden = state === 'denied';
  }

  async function checkCamera() {
    try {
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      if (!cams.length) return setReady('ready-cam', 'warn', 'No camera found');
      const ipevo = cams.find((d) => /ipevo/i.test(d.label));
      setReady('ready-cam', 'ok', ipevo ? `Camera: ${ipevo.label.replace(/\s*\(.*\)$/, '')}` : cams[0].label ? `Camera: ${cams[0].label.replace(/\s*\(.*\)$/, '')}` : 'Camera found');
    } catch { setReady('ready-cam', 'warn', 'Camera unavailable'); }
  }

  function checkAins() {
    const support = ainsSupport({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints });
    if (!support.ok) return setReady('ready-ains', 'off', 'Noise suppression: not in this browser');
    setReady('ready-ains', prefs.get('audio.ains', true) ? 'ok' : 'off', prefs.get('audio.ains', true) ? 'Noise suppression on' : 'Noise suppression off');
  }

  /** From the app's health check. */
  function setServer({ online, voiceReady }) {
    if (!online) setReady('ready-aria', 'warn', 'Server offline');
    else if (!voiceReady) setReady('ready-aria', 'warn', 'Aria not configured (.env)');
    else setReady('ready-aria', 'ok', 'Aria online');
  }

  // Mic test: 5 s level meter, then the microphone is released.
  $('#ready-mic-test').addEventListener('click', async () => {
    const meter = $('#ready-meter');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return checkMic(); }
    checkMic();
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    const bars = [...meter.children];
    meter.hidden = false;
    const t0 = performance.now();
    (function tick() {
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
      const level = Math.min(5, Math.round((peak / 64) * 5));
      bars.forEach((b, i) => b.classList.toggle('on', i < level));
      if (performance.now() - t0 < 5000) requestAnimationFrame(tick);
      else { stream.getTracks().forEach((t) => t.stop()); ctx.close(); meter.hidden = true; }
    }());
  });

  function refresh() {
    syncGrade();
    renderWelcome();
    checkMic();
    checkCamera();
    checkAins();
  }
  navigator.mediaDevices?.addEventListener?.('devicechange', checkCamera);
  refresh();

  return { refresh, setServer };
}

function svgIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ico');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

/** Switch between the landing page and the studio (same document). */
export function setView(view) {
  document.body.dataset.view = view === 'studio' ? 'studio' : 'home';
  $$('#home [data-start]').forEach((b) => { b.tabIndex = view === 'studio' ? -1 : 0; });
}
