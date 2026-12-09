// App bootstrap: wires components, layout focus, tabs, server health, voice session, shortcuts.
import { $, $$, setPill, toast, isTypingTarget, prefs } from './ui.js';
import { api } from './api.js';
import { HEALTH_POLL_MS } from './config.js';
import { initCameraPanel } from './components/camera-panel.js';
import { initCaptures } from './components/captures.js';
import { initAvatar } from './components/avatar.js';
import { initSettings } from './components/settings.js';
import { initTranscript } from './components/transcript.js';
import { initSessionControls } from './components/session-controls.js';
import { initVisionPanel } from './components/vision-panel.js';
import { VisionController } from './vision/vision-controller.js';
import { initLessonBoard } from './components/lesson-board.js';
import { initLessonContext } from './components/lesson-context.js';
import { initProgress } from './components/progress.js';
import { initHome, setView } from './components/home.js';
import { initLessonEnd } from './components/lesson-end.js';
import { initPresenter } from './components/presenter.js';
import { studentId } from './memory/recorder.js';
import { HandoverController } from './handover/handover-controller.js';
import { initHandoverCard } from './components/handover-card.js';

const app = $('#app');
const tutorReady = (cfg) => Boolean(cfg?.features?.conversationalAI);

let lessonBoard; // set below; the avatar PiP reports the board area it covers
const avatar = initAvatar({ onReserve: (r) => lessonBoard?.board.setReserve(r) });
if (new URLSearchParams(location.search).has('debug')) window.__avatar = avatar;
let vision; // VisionController (created after camera + voice)
const captures = initCaptures({ onAsk: (shot) => { selectTab($('#tab-vision')); vision?.lookAtCapture(shot); } });
let progress; // set below (needs the voice session)
const settings = initSettings({ avatar, onForget: () => progress?.refresh(), getVoice: () => voice?.session });
const cameraPanel = initCameraPanel({ onCapture: (shot) => captures.add(shot) });
const transcript = initTranscript();
const visionPanel = initVisionPanel();

// ---- Tabs (roving tabindex, arrow keys) ----
const tabs = $$('.tabs [role="tab"]');
function selectTab(tab, focus = false) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(`#${t.getAttribute('aria-controls')}`).hidden = !on;
  }
  if (tab.id === 'tab-vision') visionPanel.clearDot();
  if (focus) tab.focus();
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => selectTab(t));
  t.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (d) selectTab(tabs[(i + d + tabs.length) % tabs.length], true);
  });
});

// ---- Voice session (Phase 2) ----
const voice = initSessionControls({
  avatar,
  transcript,
  onLive: (live) => { if (live) selectTab($('#tab-transcript')); },
});

// ---- Lesson board (Phase 4): demo lessons + Aria's [board] tags in sync with her voice ----
lessonBoard = initLessonBoard({ voice: voice.session });
const lessonContext = initLessonContext({ board: lessonBoard.board });

// ---- Learning memory (Phase 6.3): Progress tab ----
progress = initProgress({ voice: voice.session, board: lessonBoard.board, lesson: lessonContext });

// ---- Visual intelligence (Phase 3) ----
vision = new VisionController({
  cameraPanel,
  voice: voice.session,
  autoSync: prefs.get('vision.autoSync', true),
});
vision.addEventListener('busy', ({ detail }) => visionPanel.setBusy(detail.busy, detail.kind));
vision.addEventListener('observation', ({ detail }) => {
  visionPanel.render(detail);
  if (detail.delivered && detail.kind !== 'prefetch') lessonBoard.showObservation(detail.observation, detail.imageUrl);
  if (detail.kind !== 'prefetch' && !detail.delivered) selectTab($('#tab-vision'));
});
vision.addEventListener('error', ({ detail }) => toast({ title: detail.message, tone: 'warning', timeout: 6000 }));
voice.session.addEventListener('transcript', ({ detail }) => vision.onTranscript(detail.turns));

// ---- Human-tutor handoff: consent card + status while the PSTN call happens (lesson keeps running) ----
const handover = new HandoverController({ voice: voice.session, isAvailable: () => Boolean(serverConfig?.features?.humanHandover) });
const handoverCard = initHandoverCard({ onConfirm: () => handover.confirm(), onCancel: () => handover.cancel(), onCancelCall: () => handover.cancelCall(), onDismiss: () => handover.dismiss() });
handover.addEventListener('state', ({ detail }) => { console.info(`[handover] state → ${detail.state}${detail.view ? ` (${detail.view.state})` : ''}`); handoverCard.render(detail); });
if (new URLSearchParams(location.search).has('debug')) window.__handover = handover; // ?debug: __handover._set('asking') shows the card
console.info('[handover] ready');
voice.session.addEventListener('transcript', ({ detail }) => handover.onTranscript(detail.turns));
voice.session.addEventListener('status', ({ detail }) => { if (detail.status === 'starting' || detail.status === 'idle') handover.resetSession(); });
// Clean slate for the next lesson. Runs when a lesson starts and when the student goes back to
// Home — not on session end, so the board/transcript stay readable under the end-of-lesson card.
function resetStudio() {
  vision.resetSession();
  visionPanel.reset();
  transcript.reset();
  lessonContext.reset();
}
voice.session.addEventListener('status', ({ detail }) => {
  if (detail.status === 'starting') { vision.resetSession(); visionPanel.reset(); lessonContext.reset(); }
  if (detail.status === 'idle') vision.resetSession();
});

// ---- Home (landing) ⇄ studio ----
/** Start from a landing-page card. Runs inside the click → mic + audio permissions stay valid. */
function startLesson(intent = 'new') {
  if (!voice.start(intent)) return;
  if (intent === 'homework' && cameraPanel.camera.state !== 'live' && cameraPanel.camera.state !== 'requesting') cameraPanel.toggle();
  setView('studio');
}
function goHome() {
  if (voice.session.isActive) return;
  lessonBoard.resetBoard();
  resetStudio();
  setView('home');
  home.refresh();
}
const home = initHome({ onStart: startLesson });
// Brand in the studio top bar → Home (between lessons).
const brand = $('.topbar .brand');
brand.title = 'Home';
brand.addEventListener('click', () => {
  if (voice.session.isActive) return toast({ title: 'End the lesson first to go home', tone: 'info' });
  goHome();
});
initLessonEnd({ voice: voice.session, lesson: lessonContext, onHome: goHome, onAgain: () => startLesson('new') });
// "Practise weak spot" from Home: once Aria has greeted, start the checked practice round.
voice.session.addEventListener('status', ({ detail }) => {
  if (detail.status !== 'live' || voice.session.intent !== 'practice') return;
  setTimeout(() => {
    if (voice.session.status !== 'live') return;
    api.memoryPractice({ student_id: studentId(), agent_id: voice.session.agentId, mode: 'weak' })
      .then((r) => toast({ title: 'Practice starting', text: `${r.title} · ${r.count} problems`, tone: 'success' }))
      .catch((err) => toast({ title: 'Couldn’t start practice', text: err.message, tone: 'warning' }));
  }, 2500);
});
initPresenter({ voice: voice.session, getConfig: () => serverConfig });
// Skip the landing page: ?studio (also implied by ?demo / ?presenter for quick demos).
{
  const q = new URLSearchParams(location.search);
  if (q.has('studio') || q.has('demo')) setView('studio');
}
// Dial 2: auto-sync follows the page only while a problem is active.
const followChip = $('#follow-chip');
vision.addEventListener('problem', ({ detail }) => {
  followChip.hidden = !detail.active;
  $('#follow-label').textContent = detail.label ? `Following ${detail.label}` : 'Following';
  if (!detail.active && detail.reason === 'solved') toast({ title: 'Solved — auto-sync paused', text: 'Name the next problem or ask Aria to look to resume.', tone: 'success' });
});
followChip.addEventListener('click', () => vision.stopFollowing());
const lookNow = () => vision.look({ source: 'button' });
$('#dock-look').addEventListener('click', lookNow);

const autoSwitch = $('#set-autosync');
const renderAuto = () => autoSwitch.setAttribute('aria-checked', String(vision.autoSync));
autoSwitch.addEventListener('click', () => {
  vision.setAutoSync(!vision.autoSync);
  prefs.set('vision.autoSync', vision.autoSync);
  renderAuto();
});
renderAuto();

// ---- Layout focus: board ⇄ camera ----
function setFocus(focus) {
  app.dataset.focus = focus;
  const cameraMain = focus === 'camera';
  const expand = $('#cam-expand');
  expand.querySelector('use').setAttribute('href', cameraMain ? '#i-shrink' : '#i-expand');
  expand.setAttribute('aria-label', cameraMain ? 'Return camera to side panel' : 'Expand camera to main view');
  expand.dataset.tip = cameraMain ? 'Collapse (F)' : 'Expand (F)';
  const dockFocus = $('#dock-focus');
  dockFocus.setAttribute('aria-pressed', String(cameraMain));
  dockFocus.setAttribute('aria-label', cameraMain ? 'Switch main view to board' : 'Switch main view to camera');
  if (cameraMain) {
    $('#camera-panel').dataset.collapsed = 'false';
    $('#cam-collapse').setAttribute('aria-expanded', 'true');
  }
}
const toggleFocus = () => setFocus(app.dataset.focus === 'camera' ? 'board' : 'camera');
$('#cam-expand').addEventListener('click', toggleFocus);
$('#dock-focus').addEventListener('click', toggleFocus);
$('#board-restore').addEventListener('click', () => setFocus('board'));

// ---- Server health + config ----
const serverPill = $('#server-pill');
let online = null;
let serverConfig = null;

async function checkHealth() {
  try {
    const health = await api.health();
    if (!serverConfig) {
      serverConfig = await api.config().catch(() => null);
      voice.setReady(tutorReady(serverConfig), serverConfig?.voice?.missing);
    }
    home.setServer({ online: true, voiceReady: tutorReady(serverConfig) });
    if (online === false) toast({ title: 'Server reconnected', tone: 'success' });
    online = true;
    serverPill.hidden = true; // shown only when the server is unreachable
    settings.setSystemInfo({ health, config: serverConfig, online });
  } catch {
    if (online !== false) {
      setPill(serverPill, 'danger', 'Server offline');
      serverPill.hidden = false;
      if (online === true) toast({ title: 'Server unreachable', text: 'Is `npm start` still running?', tone: 'danger' });
    }
    online = false;
    settings.setSystemInfo({ online });
    home.setServer({ online: false });
  }
}
checkHealth();
setInterval(checkHealth, HEALTH_POLL_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkHealth(); });

// ---- Keyboard shortcuts ----
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (captures.isOpen()) return captures.close();
    return settings.close();
  }
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || isTypingTarget(e.target) || captures.isOpen()) return;
  const key = e.key.toLowerCase();
  if (key === 'c') { e.preventDefault(); cameraPanel.capture(); }
  if (key === 'f') { e.preventDefault(); toggleFocus(); }
  if (key === 'm') { e.preventDefault(); voice.toggleMic(); }
  if (key === 'l') { e.preventDefault(); lookNow(); }
});

// Release devices cleanly when leaving.
window.addEventListener('pagehide', () => cameraPanel.camera.stop());
