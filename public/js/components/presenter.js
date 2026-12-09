// Presenter mode (open the app with ?presenter): a small live panel for customer demos showing the
// ConvoAI pipeline — per-module latency reported by the agent (RTM "message.metrics": LLM, TTS),
// the reply time measured in the browser (Aria starts thinking → starts speaking), and the stack.
// Students never see it. Pure helpers are unit tested (tests/landing.test.js).
import { $ } from '../ui.js';
import { noiseSuppression } from '../voice/noise-suppression.js';

/** Rolling stats: keep the last n values per key → { last, avg }. Pure. */
export function createStats(n = 5) {
  const series = new Map();
  return {
    add(key, value) {
      if (!Number.isFinite(value)) return;
      const arr = series.get(key) || [];
      arr.push(value);
      if (arr.length > n) arr.shift();
      series.set(key, arr);
    },
    get(key) {
      const arr = series.get(key);
      if (!arr?.length) return null;
      return { last: arr.at(-1), avg: arr.reduce((a, b) => a + b, 0) / arr.length };
    },
    clear() { series.clear(); },
  };
}

const LABELS = { llm: 'AI model (LLM)', mllm: 'Multimodal model', tts: 'Voice (TTS)' };
export const metricLabel = (m) => `${LABELS[m?.type] || m?.type || 'Agent'}${m?.name ? ` · ${String(m.name).toUpperCase()}` : ''}`;
const fmt = (ms) => (ms == null ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);

export function initPresenter({ voice, getConfig }) {
  if (!new URLSearchParams(location.search).has('presenter')) return null;
  const panel = $('#presenter');
  const stats = createStats(5);
  const labels = new Map(); // key → label
  let thinkingAt = 0;

  const row = (label, value, cls = '') => `<div class="presenter__row ${cls}"><span>${label}</span><b>${value}</b></div>`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function render() {
    const cfg = getConfig?.() || {};
    const reply = stats.get('reply');
    const metricRows = [...labels.entries()].map(([k, label]) => {
      const s = stats.get(k);
      return row(esc(label), `${fmt(s?.last)} <small>avg ${fmt(s?.avg)}</small>`);
    }).join('') || row('Agent metrics', '<small>waiting for the first reply…</small>');
    const ains = noiseSuppression.status;
    panel.innerHTML = `
      <p class="presenter__title"><span class="presenter__dot"></span>Live pipeline</p>
      ${row('Reply time ≈', `${fmt(reply?.last)} <small>avg ${fmt(reply?.avg)}</small>`, 'presenter__row--hero')}
      ${metricRows}
      <div class="presenter__sep"></div>
      ${row('Speech recognition', esc(cfg.voice?.asr || 'ARES'))}
      ${row('LLM', esc(cfg.voice?.llm || '—'))}
      ${row('Voice', esc(cfg.voice?.tts || 'Murf'))}
      ${row('Avatar', voice.avatarExpected ? 'Anam ●' : 'off')}
      ${row('Noise suppression', ains === 'on' ? 'AI ●' : ains === 'light' ? 'light' : ains)}
      <p class="presenter__note">Reply time = Aria starts thinking → starts speaking, measured in the browser. Module values are reported by the agent.</p>`;
  }

  voice.addEventListener('metric', ({ detail }) => {
    const m = detail.metric;
    if (!m || typeof m.value !== 'number') return;
    const key = `${m.type}:${m.name || ''}`;
    labels.set(key, metricLabel(m));
    stats.add(key, m.value);
    render();
  });
  voice.addEventListener('agent', ({ detail }) => {
    const st = detail.uiState;
    if (st === 'thinking') { if (!thinkingAt) thinkingAt = performance.now(); return; }
    if (st === 'speaking' && thinkingAt) {
      stats.add('reply', performance.now() - thinkingAt);
      render();
    }
    thinkingAt = 0;
  });
  voice.addEventListener('status', ({ detail }) => {
    if (detail.status === 'starting') { stats.clear(); labels.clear(); }
    panel.hidden = detail.status !== 'live' && detail.status !== 'starting';
    render();
  });
  noiseSuppression.addEventListener('status', render);
  return { render };
}
