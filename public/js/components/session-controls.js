// Wires VoiceSession → dock controls, top-bar session pill, avatar state and transcript panel.
import { $, setPill, toast } from '../ui.js';
import { VoiceSession } from '../voice/voice-session.js';
import { formatDuration } from '../voice/transcript-utils.js';

export function initSessionControls({ avatar, transcript, onLive }) {
  const session = new VoiceSession();
  const btn = $('#dock-session');
  const btnLabel = $('#dock-session-label');
  const btnIcon = btn.querySelector('use');
  const micBtn = $('#dock-mic');
  const pill = $('#session-pill');
  let ready = false; // server says voice is configured
  let missing = [];
  let timer = null;

  const LABELS = {
    idle: ['Start session', '#i-spark'],
    starting: ['Connecting…', '#i-spark'],
    live: ['End session', '#i-phone-off'],
    ending: ['Ending…', '#i-phone-off'],
    error: ['Start session', '#i-spark'],
  };

  function renderButton(status) {
    const [label, icon] = LABELS[status] || LABELS.idle;
    btnLabel.textContent = label;
    btnIcon.setAttribute('href', icon);
    btn.dataset.state = status;
    btn.disabled = status === 'starting' || status === 'ending';
    btn.setAttribute('aria-busy', String(btn.disabled));
  }

  function renderMic() {
    const live = session.status === 'live';
    micBtn.disabled = !live;
    const on = session.micEnabled;
    micBtn.setAttribute('aria-pressed', String(live && !on));
    micBtn.querySelector('use').setAttribute('href', on ? '#i-mic' : '#i-mic-off');
    micBtn.dataset.tip = !live ? 'Microphone (in session)' : on ? 'Mute (M)' : 'Unmute (M)';
    micBtn.setAttribute('aria-label', on ? 'Mute microphone' : 'Unmute microphone');
    micBtn.classList.toggle('is-muted', live && !on);
  }

  function startTimer() {
    stopTimer();
    timer = setInterval(() => setPill(pill, 'live', `Live · ${formatDuration(Date.now() - session.startedAt)}`), 1000);
  }
  function stopTimer() { clearInterval(timer); timer = null; }

  session.addEventListener('status', ({ detail }) => {
    renderButton(detail.status);
    renderMic();
    document.body.dataset.session = detail.status;
    switch (detail.status) {
      case 'starting':
        setPill(pill, 'busy', 'Connecting…');
        transcript.reset();
        transcript.setLiveMode(true);
        onLive?.(true);
        break;
      case 'live':
        setPill(pill, 'live', 'Live · 00:00');
        startTimer();
        break;
      case 'error':
        stopTimer();
        setPill(pill, 'danger', 'Session failed');
        transcript.setLiveMode(false);
        toast({ title: 'Couldn’t start the session', text: detail.error?.message, tone: 'danger', timeout: 9000 });
        onLive?.(false);
        break;
      default:
        stopTimer();
        setPill(pill, 'neutral', ready ? 'AI teacher · all subjects' : 'Voice not configured');
        transcript.setLiveMode(false);
        onLive?.(false);
    }
  });

  session.addEventListener('agent', ({ detail }) => avatar.setState(detail.uiState));
  session.addEventListener('avatar', ({ detail }) => avatar.setVideo(detail));
  session.addEventListener('transcript', ({ detail }) => transcript.render(detail.turns));
  session.addEventListener('metric', ({ detail }) => transcript.setMetric(detail.metric));
  session.addEventListener('mic', renderMic);
  session.addEventListener('issue', ({ detail }) => toast({ title: detail.message, tone: detail.tone, timeout: 7000 }));

  /** Start with a landing-page intent (new | continue | practice | homework). false = not started. */
  function start(intent = 'new') {
    if (session.status !== 'idle' && session.status !== 'error') return false;
    if (!ready) {
      const list = missing.length ? missing.join(', ') : 'the Agora, LLM and Murf keys';
      toast({ title: 'Voice agent not configured', text: `Add ${list} to .env, then restart the server.`, tone: 'warning', timeout: 9000 });
      return false;
    }
    session.start({ intent });
    return true;
  }

  function toggleSession() {
    if (session.status === 'live') return session.stop();
    return start('new');
  }
  const toggleMic = () => session.status === 'live' && session.setMicEnabled(!session.micEnabled);

  btn.addEventListener('click', toggleSession);
  micBtn.addEventListener('click', toggleMic);
  window.addEventListener('pagehide', () => session.abandon());

  function setReady(isReady, missingKeys = []) {
    ready = isReady;
    missing = missingKeys;
    if (session.status === 'idle') setPill(pill, isReady ? 'neutral' : 'warning', isReady ? 'AI teacher · all subjects' : 'Voice not configured');
  }

  renderButton('idle');
  renderMic();
  return { session, start, toggleSession, toggleMic, setReady, get ready() { return ready; } };
}
