// End-of-lesson card: after a session the board stays for review and this card shows the duration,
// topic and the AI summary (written by the server a few seconds after the session ends).
import { $ } from '../ui.js';
import { api } from '../api.js';
import { studentId } from '../memory/recorder.js';

const POLL_MS = 3000;
const POLL_FOR_MS = 36000;

export function initLessonEnd({ voice, lesson, onHome, onAgain }) {
  const card = $('#lesson-end');
  const meta = $('#lesson-end-meta');
  const summary = $('#lesson-end-summary');
  const next = $('#lesson-end-next');
  let started = 0;
  let sessionId = null;
  let topic = '';
  let wasLive = false;
  let poll = null;

  const hide = () => { card.hidden = true; clearTimeout(poll); };

  voice.addEventListener('status', ({ detail }) => {
    if (detail.status === 'starting') { hide(); wasLive = false; }
    if (detail.status === 'live') { wasLive = true; started = Date.now(); sessionId = voice.sessionId; }
    if (detail.status === 'ending' && wasLive) topic = lesson?.current?.()?.topic || '';
    if (detail.status === 'idle' && wasLive) { wasLive = false; show(); }
  });

  function show() {
    const minutes = Math.max(1, Math.round((Date.now() - started) / 60000));
    meta.textContent = [`${minutes} min`, topic].filter(Boolean).join(' · ');
    next.hidden = true;
    if (!sessionId) {
      summary.textContent = 'Nice work today!';
      summary.classList.remove('is-loading');
    } else {
      summary.textContent = 'Writing your lesson summary…';
      summary.classList.add('is-loading');
      const until = Date.now() + POLL_FOR_MS;
      const id = sessionId;
      const check = async () => {
        try {
          const { sessions = [] } = await api.memoryOverview(studentId());
          const s = sessions.find((x) => x.id === id);
          if (s?.summary) {
            summary.textContent = s.summary;
            summary.classList.remove('is-loading');
            if (s.nextSteps?.[0]) { next.textContent = `Next: ${s.nextSteps[0]}`; next.hidden = false; }
            if (!topic && s.topics?.[0]) meta.textContent += ` · ${s.topics[0]}`;
            return;
          }
        } catch { /* memory off → fall through */ }
        if (Date.now() < until && !card.hidden) poll = setTimeout(check, POLL_MS);
        else if (summary.classList.contains('is-loading')) {
          summary.textContent = 'Nice work today! Your progress is in the Progress tab.';
          summary.classList.remove('is-loading');
        }
      };
      poll = setTimeout(check, POLL_MS);
    }
    card.hidden = false;
  }

  $('#lesson-end-close').addEventListener('click', hide);
  $('#lesson-end-home').addEventListener('click', () => { hide(); onHome?.(); });
  $('#lesson-end-again').addEventListener('click', () => { hide(); onAgain?.(); });

  return { hide };
}
