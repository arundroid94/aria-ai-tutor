// Lesson board panel: mounts the TeachingBoard into the board panel, falls back to the static
// preview if the engine bundle is missing, and offers demo lessons (Phase 1, no AI yet).
import { $, setPill, toast } from '../ui.js';
import { TeachingBoard } from '../board/teaching-board.js';
import { DemoPlayer } from '../board/demo-player.js';
import { DEMO_LESSONS } from '../board/demo-lessons.js';
import { BoardSync } from '../board/board-sync.js';
import { planNotebook } from '../board/notebook.js';
import { SessionRecorder } from '../memory/recorder.js';
import { api } from '../api.js';

export function initLessonBoard({ voice } = {}) {
  const live = $('#board-live');
  const staticPreview = $('#board-canvas');
  const pill = $('#board-pill');
  const caption = $('#board-caption');
  const demoBtn = $('#board-demo-btn');
  const demoLabel = $('#board-demo-label');
  const menu = $('#board-demo-menu');
  const clearBtn = $('#board-clear');
  const emptyState = $('#board-empty');

  const board = new TeachingBoard($('#board-surface'));
  const player = new DemoPlayer(board);

  const STATES = {
    idle: ['neutral', 'Board'],
    loading: ['busy', 'Loading board…'],
    ready: ['success', 'Board ready'],
    error: ['danger', 'Board offline'],
  };
  board.addEventListener('state', ({ detail }) => {
    setPill(pill, ...(STATES[detail.state] || STATES.idle));
    pill.hidden = detail.state === 'ready'; // only loading / offline are worth showing
    const ok = detail.state === 'ready';
    live.hidden = !ok && detail.state !== 'loading';
    staticPreview.hidden = ok || detail.state === 'loading';
    demoBtn.disabled = !ok;
    clearBtn.disabled = !ok;
    if (detail.state === 'error') {
      $('#board-ribbon-text').textContent = 'Static design preview — the lesson board could not load (run npm install).';
      toast({ title: 'Lesson board unavailable', text: detail.error?.message, tone: 'warning', timeout: 8000 });
    }
  });

  // ---- demo lessons menu: hidden for students; open the app with ?demo to show it (presentations) ----
  const demoAllowed = new URLSearchParams(location.search).has('demo');
  $('.board__demo').hidden = !demoAllowed;
  for (const lesson of DEMO_LESSONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.innerHTML = '<span></span><small></small>';
    b.firstChild.textContent = lesson.title;
    b.lastChild.textContent = `${lesson.mode} · ${lesson.steps.length} steps`;
    b.addEventListener('click', () => { closeMenu(); player.play(lesson); });
    menu.appendChild(b);
  }
  const closeMenu = () => { menu.hidden = true; demoBtn.setAttribute('aria-expanded', 'false'); };
  demoBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (player.playing) { player.stop(); return; }
    menu.hidden = !menu.hidden;
    demoBtn.setAttribute('aria-expanded', String(!menu.hidden));
    if (!menu.hidden) menu.querySelector('button')?.focus();
  });
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) closeMenu(); });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); demoBtn.focus(); } });

  player.addEventListener('step', ({ detail }) => {
    caption.hidden = false;
    caption.textContent = detail.say;
    demoBtn.dataset.playing = 'true';
    demoLabel.textContent = `Stop · ${detail.index + 1}/${detail.total}`;
    demoBtn.firstElementChild.firstElementChild.setAttribute('href', '#i-stop');
  });
  player.addEventListener('end', () => {
    setTimeout(() => { if (!player.playing) caption.hidden = true; }, 2500);
    demoBtn.dataset.playing = 'false';
    demoLabel.textContent = 'Demo lesson';
    demoBtn.firstElementChild.firstElementChild.setAttribute('href', '#i-play');
  });

  // Clear: during a live lesson a second click (within 4 s) confirms, so one stray click can't wipe Aria's board.
  let clearArmed = null;
  const disarmClear = () => { clearTimeout(clearArmed); clearArmed = null; clearBtn.classList.remove('is-armed'); clearBtn.dataset.tip = 'Clear board'; };
  clearBtn.addEventListener('click', () => {
    if (voice?.status === 'live' && !clearArmed) {
      clearBtn.classList.add('is-armed');
      clearBtn.dataset.tip = 'Click again to clear';
      clearArmed = setTimeout(disarmClear, 4000);
      return;
    }
    disarmClear();
    player.stop(); caption.hidden = true; board.clear();
  });

  // Placeholder while the board is empty.
  const renderEmpty = () => { emptyState.hidden = board.objects.size > 0; };
  board.addEventListener('applied', renderEmpty);

  // ---- Aria drives the board: tags in her transcript, applied as she speaks ----
  let protectUntil = 0; // a page question just shown must survive Aria's reflexive "clear"
  // Phase 6: what Aria teaches on the board is recorded as small learning events (no transcript).
  const recorder = new SessionRecorder({ send: api.memoryEvents, end: api.memoryEnd, beacon: api.memoryEndBeacon });
  addEventListener('pagehide', () => recorder.stop({ beacon: true }));
  const sync = new BoardSync({
    apply: (ops) => (recorder.push(ops), board.apply(Date.now() < protectUntil ? ops.filter((o) => o.op !== 'clear') : ops).then((r) => { if (r.rejected.length) console.warn('[board] Aria tag rejected', r.rejected); })),
    log: (...a) => console.warn('[board]', ...a),
  });
  /** Fresh board for a new session (and after a session ends). */
  function resetBoard() {
    player.stop();
    caption.hidden = true;
    protectUntil = 0;
    sync.reset();
    return board.clear();
  }
  voice?.addEventListener('status', ({ detail }) => {
    // Demo lessons only between sessions (they would overwrite Aria's board mid-lesson).
    const inSession = detail.status === 'starting' || detail.status === 'live' || detail.status === 'ending';
    $('.board__demo').hidden = inSession || !demoAllowed;
    if (inSession) { closeMenu(); player.stop(); }
    if (detail.status !== 'live') disarmClear();
    // New lesson → fresh board. After a lesson the board stays for review (end-of-lesson card);
    // it is cleared when the next one starts or the student goes back to Home.
    if (detail.status === 'starting') resetBoard();
    if (detail.status === 'live') recorder.start(voice.sessionId);
    else if (detail.status === 'ending' || detail.status === 'idle' || detail.status === 'error') recorder.stop();
  });
  voice?.addEventListener('transcript', ({ detail }) => { sync.onTranscript(detail.turns); recorder.setTurns(detail.turns); });

  /**
   * Camera observation delivered to Aria → show the page on the board right away (Phase 4.3):
   *   • a photo of the question cut from the frame + the question typed out
   *   • a photo of the student's working, one region per written line (step1…stepN)
   *   • ✓ / red circle from the exact maths check
   * Aria is told the same ids (services/session-context.js uses the same planNotebook()).
   */
  async function showObservation(obs, imageUrl) {
    const plan = planNotebook(obs);
    if (!plan || board.objects.has(plan.ids.question) || board.objects.has(plan.ids.work)) return;
    protectUntil = Date.now() + 30000;
    const ops = [{ op: 'section', id: plan.ids.section, title: '' }];
    const n = obs.requestedQuestion?.number;
    const frame = imageUrl ? await loadImage(imageUrl).catch(() => null) : null;
    if (frame && plan.photoBox) {
      const crop = cropImage(frame, plan.photoBox, 760);
      if (crop) ops.push({ op: 'question', id: plan.ids.photo, image: crop, label: n ? `Question ${n} · from your page` : 'From your page' });
    }
    if (plan.question) ops.push({ op: 'question', id: plan.ids.question, label: 'Question', ...plan.question });
    if (frame && plan.work) {
      const crop = cropImage(frame, plan.work.box, 620);
      if (crop) ops.push({ op: 'question', id: plan.ids.work, image: crop, parts: plan.work.parts, label: 'Your working' });
    }
    const r = await board.apply(ops);
    // TeX the renderer cannot typeset → fall back to the plain statement.
    if (plan.question?.tex && r.rejected.some((x) => x.raw?.id === plan.ids.question)) {
      await board.apply([{ op: 'question', id: plan.ids.question, label: 'Question', text: plan.statement }]);
    }
    if (board.objects.has(plan.ids.work) && plan.marks.length) await board.apply(plan.marks);
  }

  board.mount();
  if (new URLSearchParams(location.search).has('debug')) window.__board = { board, player, sync, showObservation, lessons: DEMO_LESSONS };
  return { board, player, showObservation, resetBoard };
}

const loadImage = (url) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('frame image failed to load'));
  img.src = url;
});

/** Cut a fractional box out of the camera frame → { dataURL, width, height } (JPEG, ≤ maxW wide). */
function cropImage(img, box, maxW) {
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const sx = box.x * W; const sy = box.y * H; const sw = box.w * W; const sh = box.h * H;
  if (sw < 8 || sh < 8) return null;
  const scale = Math.min(1, maxW / sw);
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale);
  c.height = Math.round(sh * scale);
  c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return { dataURL: c.toDataURL('image/jpeg', 0.88), width: c.width, height: c.height };
}
