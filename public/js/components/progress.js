// Progress panel (Phase 6.3): what the learning memory knows — sessions, streak, skills, mistakes
// to watch for, fixed mistakes and session history. Read-only; all text is set via textContent.
import { $, toast } from '../ui.js';
import { api } from '../api.js';
import { studentId } from '../memory/recorder.js';
import { levelOf, streakDays, whenText, groupSkills } from '../memory/progress-utils.js';
import { weakTarget, lessonTarget } from '../memory/practice-target.js';

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
};
const icon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
};

export function initProgress({ voice, board, lesson } = {}) {
  const tab = $('#tab-progress');
  const root = $('#progress-root');
  let loading = false;
  let loadedOnce = false;
  let profile = null;      // last loaded learning profile (for the weak-spot target)
  let practising = false;
  const card = $('#practice-card');

  const isOpen = () => tab.getAttribute('aria-selected') === 'true';

  function empty(title, text, tone = '') {
    return h('div', { class: 'empty' },
      h('span', { class: `empty-icon${tone}` }, icon('chart')),
      h('p', { class: 'empty__title' }, title),
      h('p', { class: 'empty__text' }, text));
  }

  // ---- Practice (6.4): weak spot (from memory) or this lesson (board topic); needs a live session ----
  function renderPractice() {
    const live = voice?.status === 'live' && voice.agentId;
    const cur = lesson?.current?.() || {};
    const weak = weakTarget(profile);
    const here = lessonTarget(cur.topic, cur.subject);
    const btn = (mode, label, target) => {
      const b = h('button', { class: 'btn btn--ghost btn--sm pg-practice__btn', type: 'button', disabled: !live || practising || !target, title: target?.skill },
        h('span', { class: 'pg-practice__kind' }, label), h('span', { class: 'pg-practice__what' }, target ? target.skill : '—'));
      b.addEventListener('click', () => startPractice(mode));
      return b;
    };
    card.replaceChildren(
      h('div', { class: 'pg-practice__head' }, icon('target'), h('span', {}, 'Practice with Aria'),
        practising ? h('span', { class: 'spinner spinner--sm', 'aria-hidden': 'true' }) : null),
      h('p', { class: 'pg-meta' }, practising ? 'Preparing 3 checked problems…'
        : live ? '3 short problems, one at a time. Answer by voice or show your notebook.'
          : 'Start a session, then practise here.'),
      h('div', { class: 'pg-practice__btns' },
        weak ? btn('weak', weak.kind === 'mistake' ? 'Fix a mistake' : 'Weak spot', weak) : null,
        btn('lesson', 'This lesson', here)));
  }

  async function startPractice(mode) {
    if (practising) return;
    const cur = lesson?.current?.() || {};
    practising = true;
    renderPractice();
    try {
      const r = await api.memoryPractice({ student_id: studentId(), agent_id: voice.agentId, mode, topic: cur.topic, subject: cur.subject });
      toast({ title: 'Practice starting', text: `${r.title} · ${r.count} problems`, tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t start practice', text: err.message, tone: 'warning' });
    } finally {
      practising = false;
      renderPractice();
    }
  }

  function render(data) {
    const { resolved = [], sessions = [] } = data;
    profile = data.profile || null;
    renderPractice();
    if (!sessions.length && !profile) {
      root.replaceChildren(empty('No learning history yet', 'Finish a session with Aria and your progress appears here: skills, mistakes to watch for and session summaries.'));
      return;
    }
    const now = Date.now();
    const out = [];

    // Stats
    out.push(h('div', { class: 'pg-stats' },
      stat(String(sessions.length), sessions.length === 1 ? 'Session' : 'Sessions'),
      stat(String(streakDays(sessions.map((s) => s.startedAt), now)), 'Day streak'),
      stat(whenText(sessions[0]?.startedAt, now), 'Last studied')));

    // Last session
    if (profile?.last) {
      out.push(h('section', { class: 'lesson-card pg-last' },
        h('p', { class: 'lesson-card__eyebrow' }, icon('book'), h('span', {}, 'Last session')),
        h('p', { class: 'pg-last__summary' }, profile.last.summary),
        profile.last.nextSteps?.[0] ? h('p', { class: 'pg-next' }, h('strong', {}, 'Next: '), profile.last.nextSteps[0]) : null));
    }

    // Skills
    const groups = groupSkills(profile?.skills);
    if (groups.length) {
      out.push(h('p', { class: 'section-label' }, 'Skills'));
      for (const g of groups) {
        out.push(h('div', { class: 'pg-group' },
          h('p', { class: 'pg-group__title' }, g.subject),
          h('ul', { class: 'pg-skills' }, g.skills.map((s) => {
            const lv = levelOf(s.mastery);
            const pct = Math.round((s.mastery ?? 0) * 100);
            return h('li', { class: `pg-skill pg-skill--${lv.key}` },
              h('div', { class: 'pg-skill__row' }, h('span', { class: 'pg-skill__name' }, s.label), h('span', { class: 'pg-chip' }, lv.label)),
              h('div', { class: 'pg-bar', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': `${s.label}: ${lv.label}` },
                h('span', { style: `width:${Math.max(4, pct)}%` })));
          }))));
      }
    }

    // Mistakes
    const open = profile?.misconceptions || [];
    if (open.length) {
      out.push(h('p', { class: 'section-label' }, 'Mistakes to watch for'));
      out.push(h('ul', { class: 'pg-list pg-list--watch' }, open.map((m) => h('li', {},
        h('span', {}, m.description),
        h('span', { class: 'pg-meta' }, [m.skill, m.times > 1 ? `seen ${m.times}×` : null].filter(Boolean).join(' · '))))));
    }
    if (resolved.length) {
      out.push(h('p', { class: 'section-label' }, 'Fixed'));
      out.push(h('ul', { class: 'pg-list pg-list--fixed' }, resolved.map((m) => h('li', {}, icon('check'), h('span', {}, m.description)))));
    }

    // History
    if (sessions.length) {
      out.push(h('p', { class: 'section-label' }, 'History'));
      out.push(h('ul', { class: 'pg-history' }, sessions.map((s) => h('li', {},
        h('details', {},
          h('summary', {},
            h('span', { class: 'pg-history__when' }, `${whenText(s.startedAt, now)} · ${new Date(s.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}${s.minutes ? ` · ${s.minutes} min` : ''}`),
            h('span', { class: 'pg-history__topics' }, s.topics?.length ? s.topics.slice(0, 3).join(' · ') : 'General')),
          h('div', { class: 'pg-history__body' },
            h('p', {}, s.summary || 'Summary not ready yet.'),
            s.strengths?.length ? h('p', { class: 'pg-meta' }, `Did well: ${s.strengths.join('; ')}`) : null,
            s.nextSteps?.length ? h('p', { class: 'pg-meta' }, `Next: ${s.nextSteps[0]}`) : null))))));
    }

    out.push(h('p', { class: 'note' }, icon('info'), 'Saved on this computer only. No camera images or conversations are stored.'));
    root.replaceChildren(...out);
  }

  function stat(value, label) {
    return h('div', { class: 'pg-stat' }, h('span', { class: 'pg-stat__value' }, value), h('span', { class: 'pg-stat__label' }, label));
  }

  async function refresh() {
    if (loading) return;
    loading = true;
    if (!loadedOnce) root.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner spinner--sm', 'aria-hidden': 'true' }), h('p', { class: 'empty__text' }, 'Loading your progress…')));
    try {
      render(await api.memoryOverview(studentId()));
      loadedOnce = true;
    } catch (err) {
      renderPractice();
      root.replaceChildren(err.status === 503
        ? empty('Learning memory is off', 'Set MEMORY_ENABLED=true (and Node 22.13+) on the server to keep progress between sessions.', ' empty-icon--warn')
        : empty('Couldn’t load progress', err.message, ' empty-icon--danger'));
    } finally {
      loading = false;
    }
  }

  // Load when the tab opens; after a session ends the summary takes a few seconds → refresh twice.
  new MutationObserver(() => { if (isOpen()) refresh(); }).observe(tab, { attributes: true, attributeFilter: ['aria-selected'] });
  board?.addEventListener('applied', () => { if (isOpen()) renderPractice(); });
  voice?.addEventListener('status', ({ detail }) => {
    renderPractice();
    if (detail.status !== 'idle') return;
    loadedOnce = false;
    for (const ms of [6000, 20000]) setTimeout(() => { if (isOpen()) refresh(); }, ms);
  });

  renderPractice();
  return { refresh, isOpen };
}
