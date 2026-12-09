// Settings drawer: open/close with focus management, agent-state preview, system info.
import { $, $$, prefs, toast, teachingPrefs } from '../ui.js';
import { api } from '../api.js';
import { studentId } from '../memory/recorder.js';
import { noiseSuppression } from '../voice/noise-suppression.js';
import { AGENT_STATES } from '../config.js';

/** getVoice: () => the VoiceSession (created after Settings), for live Teaching Preferences updates. */
export function initSettings({ avatar, onForget, getVoice } = {}) {
  const drawer = $('#settings');
  const scrim = $('#scrim');
  let returnFocus = null;

  function open() {
    returnFocus = document.activeElement;
    scrim.hidden = false;
    drawer.inert = false;
    drawer.setAttribute('aria-hidden', 'false');
    drawer.classList.add('is-open');
    drawer.querySelector('[data-action="close-settings"]').focus();
  }
  function close() {
    if (!drawer.classList.contains('is-open')) return false;
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    drawer.inert = true;
    scrim.hidden = true;
    returnFocus?.focus?.();
    return true;
  }

  $$('#open-settings, #dock-settings, [data-action="open-settings"]').forEach((b) => b.addEventListener('click', open));
  $('[data-action="close-settings"]').addEventListener('click', close);
  scrim.addEventListener('click', close);

  // Student class (1–12) → sent with the next agent start; Aria adapts to it.
  const grade = $('#set-grade');
  grade.replaceChildren(...Array.from({ length: 12 }, (_, i) => new Option(`Class ${i + 1}`, String(i + 1))));
  grade.value = String(prefs.get('student.grade', 8));
  grade.addEventListener('change', () => prefs.set('student.grade', Number(grade.value)));

  // Teaching Preferences: style + language apply live during a lesson; speed applies next session.
  const HINTS = {
    'teach.style': {
      interactive: 'Small steps with a quick check now and then. Recommended.',
      stepwise: 'One step at a time, checking each one. Good when a topic feels hard.',
      quick: 'Brisk and to the point, checks at the end. Good for revision.',
    },
    'teach.language': {
      auto: 'Aria replies in English or Hinglish, matching how you speak.',
      english: 'Aria always replies in English (you can still speak Hindi).',
      hinglish: 'Aria always replies in Hinglish, with English terms for subjects.',
    },
  };
  const TEACH_DEFAULTS = { 'teach.style': 'interactive', 'teach.language': 'auto', 'teach.speed': 'normal' };
  const teachGroups = $$('[data-pref^="teach."]');
  const renderTeach = () => teachGroups.forEach((g) => {
    const key = g.dataset.pref;
    const value = prefs.get(key, TEACH_DEFAULTS[key]);
    g.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === value)));
    const hint = HINTS[key]?.[value];
    if (hint) $(`#${g.id.replace('set-', '')}-hint`).textContent = hint;
  });
  teachGroups.forEach((g) => g.addEventListener('click', async (e) => {
    const value = e.target.closest('button')?.dataset.value;
    const key = g.dataset.pref;
    if (!value || value === prefs.get(key, TEACH_DEFAULTS[key])) return;
    prefs.set(key, value);
    renderTeach();
    const agentId = getVoice?.()?.agentId;
    if (!agentId || getVoice().status !== 'live') return;
    if (key === 'teach.speed') { toast({ title: 'Speaking speed saved', text: 'It applies from your next lesson.', tone: 'info' }); return; }
    try {
      await api.updateTeachingPrefs(agentId, teachingPrefs());
      toast({ title: 'Updated', text: 'Aria uses this from her next reply.', tone: 'success' });
    } catch (err) {
      toast({ title: 'Saved for next lesson', text: `Couldn’t update the current lesson: ${err.message}`, tone: 'warning' });
    }
  }));
  renderTeach();

  // Video avatar on/off (Anam). Disabled when the server has no Anam keys.
  const avatarSwitch = $('#set-avatar');
  const renderAvatar = () => avatarSwitch.setAttribute('aria-checked', String(prefs.get('avatar.enabled', true) && !avatarSwitch.disabled));
  avatarSwitch.addEventListener('click', () => {
    if (avatarSwitch.disabled) return;
    prefs.set('avatar.enabled', !prefs.get('avatar.enabled', true));
    renderAvatar();
  });
  renderAvatar();

  // AI noise suppression (Agora extension) — applies immediately, also during a session.
  const ainsSwitch = $('#set-ains');
  const ainsHint = $('#ains-hint');
  const strengthGroup = $('#set-ains-strength');
  const AINS_DEFAULT_HINT = ainsHint.textContent;
  const AINS_STATUS = {
    loading: 'Starting noise suppression…',
    on: 'Active: background noise is being removed from your microphone.',
    light: null, error: null, unsupported: null,
  };
  const renderAins = () => {
    const on = prefs.get('audio.ains', true);
    ainsSwitch.setAttribute('aria-checked', String(on && noiseSuppression.status !== 'unsupported'));
    const st = noiseSuppression.status;
    ainsHint.textContent = (st in AINS_STATUS ? AINS_STATUS[st] ?? noiseSuppression.reason : null) || AINS_DEFAULT_HINT;
    ainsHint.dataset.tone = st === 'error' || st === 'unsupported' ? 'warning' : st === 'on' ? 'success' : '';
    const strength = prefs.get('audio.ainsStrength', 'soft');
    strengthGroup.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === strength)));
    $('#ains-strength-field').hidden = !on;
  };
  ainsSwitch.addEventListener('click', () => {
    const on = !prefs.get('audio.ains', true);
    prefs.set('audio.ains', on);
    noiseSuppression.setEnabled(on);
    renderAins();
  });
  strengthGroup.addEventListener('click', (e) => {
    const value = e.target.closest('button')?.dataset.value;
    if (!value) return;
    prefs.set('audio.ainsStrength', value);
    noiseSuppression.setStrength(value);
    renderAins();
  });
  noiseSuppression.addEventListener('status', ({ detail }) => {
    renderAins();
    if (detail.status === 'light' || detail.status === 'error') toast({ title: 'Noise suppression', text: detail.reason, tone: 'warning' });
  });
  renderAins();

  // Forget my learning data — two clicks (the second within 5 s) because it cannot be undone.
  const forget = $('#set-forget');
  const forgetLabel = $('#set-forget-label');
  let armed = null;
  forget.addEventListener('click', async () => {
    if (!armed) {
      forgetLabel.textContent = 'Click again to erase everything';
      forget.classList.add('is-armed');
      armed = setTimeout(() => { armed = null; forgetLabel.textContent = 'Forget my learning data'; forget.classList.remove('is-armed'); }, 5000);
      return;
    }
    clearTimeout(armed);
    armed = null;
    forget.disabled = true;
    try {
      const r = await api.memoryForget(studentId());
      toast({ title: 'Learning data erased', text: r.sessions ? `${r.sessions} session${r.sessions > 1 ? 's' : ''} removed. Aria starts fresh next time.` : 'Nothing was stored yet.', tone: 'success' });
      onForget?.();
    } catch (err) {
      toast({ title: 'Couldn’t erase learning data', text: err.message, tone: 'danger' });
    } finally {
      forget.disabled = false;
      forget.classList.remove('is-armed');
      forgetLabel.textContent = 'Forget my learning data';
    }
  });

  // Agent state preview (design review only)
  const group = $('#set-agent-state');
  group.replaceChildren(...Object.entries(AGENT_STATES).map(([key, s]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.value = key;
    b.textContent = s.label;
    return b;
  }));
  const render = () => group.querySelectorAll('button')
    .forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === avatar.state)));
  group.addEventListener('click', (e) => {
    const key = e.target.closest('button')?.dataset.value;
    if (!key) return;
    avatar.setState(key);
    render();
  });
  render();

  function setSystemInfo({ health, config, online }) {
    $('#sys-server').textContent = online ? `Online · up ${health?.uptimeSeconds ?? 0}s` : 'Offline';
    if (config) {
      $('#sys-version').textContent = `v${config.version} · Phase ${config.phase}`;
      $('#sys-provider').textContent = config.voice ? `${config.voice.asr} → ${config.voice.llm} → ${config.voice.tts}` : '—';
      if (config.vision) {
        $('#sys-vision').textContent = `${config.vision.provider} (${config.vision.model})${config.features?.visualIntelligence ? '' : ' — key missing'}`;
      }
      avatarSwitch.disabled = !config.features?.avatar;
      $('#avatar-hint').textContent = config.features?.avatar
        ? 'Aria appears as a lip-synced video teacher (Anam). Applies to the next session.'
        : 'Add ANAM_API_KEY and ANAM_AVATAR_ID to .env to enable the video avatar.';
      renderAvatar();
      const configured = Object.entries(config.integrationsConfigured || {}).filter(([, v]) => v).map(([k]) => k);
      $('#sys-integrations').textContent = configured.length ? configured.join(', ') : 'None configured';
    }
  }

  return { open, close, setSystemInfo };
}
