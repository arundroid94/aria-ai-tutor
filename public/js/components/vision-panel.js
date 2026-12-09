// Vision tab: shows what Aria last saw — the frame, the transcribed steps, and the exact
// algebra-check verdict. The correct answer is never sent to the browser.
import { $, formatClock } from '../ui.js';

const PAGE_LABEL = { notebook: 'Notebook', textbook: 'Textbook', mixed: 'Textbook + notebook', blank: 'Blank page', other: 'Page' };

function verdictFor(obs) {
  if (!obs.readable || obs.confidence < 0.45) return { tone: 'warning', text: 'Page unclear — hold it flat under the camera' };
  const mc = obs.mathCheck || {};
  switch (mc.status) {
    case 'error_found': return { tone: 'danger', text: `First mistake at step ${mc.firstErrorStep} (exact check)` };
    case 'verified_correct': return { tone: 'success', text: 'Every step checks out (exact check)' };
    case 'unsupported': return { tone: 'neutral', text: 'Read by AI — exact check not available for this problem' };
    default: return { tone: 'neutral', text: obs.steps.length ? 'Read by AI' : 'No working written yet' };
  }
}

export function initVisionPanel() {
  const empty = $('#vision-empty');
  const card = $('#vision-card');
  const busyBar = $('#vision-busy');
  const tabDot = $('#vision-dot');
  const boardSub = $('#board-sub');
  const boardSubDefault = boardSub.textContent;

  function setBusy(busy, kind) {
    busyBar.hidden = !(busy && kind === 'request');
  }

  function render({ observation: obs, imageUrl, delivered, kind, cached }) {
    if (!obs) return;
    empty.hidden = true;
    card.hidden = false;
    $('#obs-img').src = imageUrl || '';
    $('#obs-img').hidden = !imageUrl;

    const badge = $('#obs-badge');
    badge.textContent = delivered ? (cached ? 'Shared with Aria · instant' : 'Shared with Aria') : kind === 'prefetch' ? 'Auto-synced' : 'Not shared (no session)';
    badge.dataset.tone = delivered ? 'live' : 'neutral';

    $('#obs-type').textContent = PAGE_LABEL[obs.pageType] || 'Page';
    $('#obs-conf').textContent = `${Math.round((obs.confidence || 0) * 100)}% legible`;
    $('#obs-time').textContent = formatClock(new Date(obs.createdAt || Date.now()));

    const v = verdictFor(obs);
    const verdict = $('#obs-verdict');
    verdict.textContent = v.text;
    verdict.dataset.tone = v.tone;

    const problem = obs.requestedQuestion
      ? `Question ${obs.requestedQuestion.number ?? ''}: ${obs.requestedQuestion.statement}`
      : obs.problem ? `Problem: ${obs.problem}` : '';
    $('#obs-problem').textContent = problem;
    $('#obs-problem').hidden = !problem;

    const list = $('#obs-steps');
    list.replaceChildren(...obs.steps.map((s, i) => {
      const r = obs.mathCheck?.steps?.[i];
      const li = document.createElement('li');
      let state = 'unknown';
      if (r?.verdict === 'equivalent') state = 'ok';
      else if (r?.verdict === 'not_equivalent') state = i + 1 === obs.mathCheck.firstErrorStep ? 'error' : 'carried';
      li.dataset.state = state;
      li.title = { ok: 'Correct', error: 'First mistake', carried: 'Follows from the earlier mistake', unknown: 'Not checked' }[state];
      const code = document.createElement('span');
      code.className = 'obs__expr';
      code.textContent = s;
      li.append(code);
      return li;
    }));
    list.hidden = !obs.steps.length;

    $('#obs-summary').textContent = obs.unclear ? `${obs.summary} Unclear: ${obs.unclear}` : obs.summary;
    $('#obs-foot').textContent = `${obs.provider} · ${obs.model} · ${(obs.latencyMs / 1000).toFixed(1)} s`;

    if (problem) boardSub.textContent = `${problem} · from your notebook`;
    if (!$('#pane-vision').hidden) tabDot.hidden = true;
    else tabDot.hidden = false;
  }

  function clearDot() { tabDot.hidden = true; }

  function reset() {
    card.hidden = true;
    empty.hidden = false;
    busyBar.hidden = true;
    tabDot.hidden = true;
    boardSub.textContent = boardSubDefault;
  }

  reset();
  return { render, setBusy, clearDot, reset };
}
