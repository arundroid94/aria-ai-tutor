// Transcript panel. The toolkit delivers the FULL transcript on every update; we reconcile it
// into keyed DOM nodes so existing bubbles are updated in place (no re-creation, no animation
// replay, no flicker). Only genuinely new turns animate in.
import { $ } from '../ui.js';
import { splitTranscript, TurnStatus } from '../voice/transcript-utils.js';
import { TEACHER_LABEL } from '../config.js';

export function initTranscript() {
  const pane = $('#pane-transcript');
  const empty = $('#transcript-empty');
  const list = $('#transcript-list');
  const metric = $('#transcript-metric');
  const tabDot = $('#transcript-dot');

  /** id → { el, who, flag, text, caret, sig } */
  const nodes = new Map();

  const nearBottom = () => pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;

  function createNode(turn) {
    const el = document.createElement('li');
    el.className = 'msg is-new';
    el.addEventListener('animationend', () => el.classList.remove('is-new'), { once: true });

    const who = document.createElement('span');
    who.className = 'msg__who';
    const name = document.createElement('span');
    const flag = document.createElement('span');
    flag.className = 'msg__flag';
    flag.textContent = 'interrupted';
    who.append(name, flag);

    const p = document.createElement('p');
    p.className = 'msg__text';
    const text = document.createTextNode('');
    const caret = document.createElement('span');
    caret.className = 'caret';
    caret.setAttribute('aria-hidden', 'true');
    p.append(text, caret);

    el.append(who, p);
    const node = { el, name, flag, text, caret, sig: '' };
    nodes.set(turn.id, node);
    return node;
  }

  function updateNode(node, turn, live) {
    const interrupted = turn.status === TurnStatus.INTERRUPTED;
    const sig = `${turn.role}|${live}|${interrupted}|${turn.text}`;
    if (sig === node.sig) return; // nothing changed → don't touch the DOM
    node.sig = sig;
    node.el.className = `msg msg--${turn.role}${live ? ' msg--live' : ''}${node.el.classList.contains('is-new') ? ' is-new' : ''}`;
    node.name.textContent = { teacher: TEACHER_LABEL, system: 'Document camera' }[turn.role] || 'You';
    node.flag.hidden = !interrupted;
    node.caret.hidden = !live || turn.role === 'system';
    // Injected camera context is for Aria, not for reading — show a compact notice instead.
    const text = turn.role === 'system' ? 'Aria looked at your page' : turn.text;
    if (node.text.data !== text) node.text.data = text; // in-place text update
  }

  function render(turns) {
    const stick = nearBottom();
    const { history, live } = splitTranscript(turns);
    const ordered = live ? [...history, live] : history;
    const keep = new Set();

    ordered.forEach((turn, i) => {
      const node = nodes.get(turn.id) ?? createNode(turn);
      updateNode(node, turn, turn === live);
      keep.add(turn.id);
      // Insert/move only when out of place — moving an element would restart its animation.
      if (list.children[i] !== node.el) list.insertBefore(node.el, list.children[i] ?? null);
    });

    for (const [id, node] of nodes) {
      if (!keep.has(id)) { node.el.remove(); nodes.delete(id); }
    }

    const hasContent = ordered.length > 0;
    list.hidden = !hasContent;
    empty.hidden = hasContent;
    tabDot.hidden = !hasContent;
    if (stick) pane.scrollTop = pane.scrollHeight;
  }

  function setMetric(m) {
    if (!m || typeof m.value !== 'number') return;
    metric.textContent = `${m.type ?? 'agent'} · ${Math.round(m.value)} ms`;
    metric.hidden = false;
  }

  function reset() {
    nodes.clear();
    list.replaceChildren();
    list.hidden = true;
    empty.hidden = false;
    metric.hidden = true;
    tabDot.hidden = true;
  }

  function setLiveMode(liveMode) {
    $('#transcript-empty-text').textContent = liveMode
      ? 'Say hello — your words and Aria’s replies appear here in real time.'
      : 'Start a session to talk with Aria. Live captions of both of you appear here.';
  }

  reset();
  return { render, setMetric, reset, setLiveMode };
}
