// Lesson context: the header breadcrumbs (subject / topic / class) and the lesson board subtitle,
// kept in step with what is on the board this session (the Lesson tab was replaced by Progress, 6.3). Sources: the board's own
// sections (title + subject that Aria gives them) and questions; the class comes from Settings.
import { $, prefs } from '../ui.js';

const ICONS = { mathematics: 'i-sigma', maths: 'i-sigma', math: 'i-sigma' };

export function initLessonContext({ board }) {
  const els = {
    icon: $('#crumb-icon'),
    subject: $('#crumb-subject'),
    topic: $('#crumb-topic'),
    grade: $('#crumb-grade'),
    boardSub: $('#board-sub'),
  };
  const DEFAULT_SUB = els.boardSub.textContent;

  let current = { topic: '', subject: '' };

  function renderGrade() {
    els.grade.textContent = `Class ${prefs.get('student.grade', 8)}`;
  }

  /** Recompute from the board (called after every applied batch). */
  function refresh() {
    const objs = board.describe();
    const sections = objs.filter((o) => o.kind === 'section' && o.text);
    const latest = sections.at(-1);
    const subject = [...sections].reverse().find((s) => s.subject)?.subject;
    current = { topic: latest ? oneLine(latest.text) : '', subject: subject || '' };

    els.subject.textContent = subject || 'All subjects';
    els.icon.setAttribute('href', `#${ICONS[String(subject || '').toLowerCase()] || 'i-book'}`);
    els.topic.textContent = latest ? oneLine(latest.text) : 'Ask Aria anything';
    els.boardSub.textContent = latest ? `${oneLine(latest.text)}${subject ? ` · ${subject}` : ''}` : DEFAULT_SUB;
  }

  function reset() {
    renderGrade();
    refresh();
  }

  board.addEventListener('applied', refresh);
  $('#set-grade')?.addEventListener('change', renderGrade);
  reset();
  return { refresh, reset, current: () => current };
}

const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 90);
