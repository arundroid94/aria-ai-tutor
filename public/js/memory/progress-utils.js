// Progress panel helpers (Phase 6.3). Pure — unit tested (tests/memory.test.js).

export const LEVELS = [
  { key: 'strong', min: 0.8, label: 'Strong' },
  { key: 'getting', min: 0.5, label: 'Getting there' },
  { key: 'practising', min: 0, label: 'Practising' },
];
export const levelOf = (mastery) => LEVELS.find((l) => (mastery ?? 0) >= l.min);

const dayIndex = (ts) => { const d = new Date(ts); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); };

/** Consecutive local days with a session, ending today or yesterday (0 otherwise). */
export function streakDays(timestamps, now = Date.now()) {
  const days = new Set((timestamps || []).filter(Number.isFinite).map(dayIndex));
  let d = dayIndex(now);
  if (!days.has(d)) d -= 1;
  let n = 0;
  while (days.has(d)) { n++; d--; }
  return n;
}

export function whenText(ts, now = Date.now()) {
  if (!Number.isFinite(ts)) return '—';
  const diff = dayIndex(now) - dayIndex(ts);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return `${diff} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** Skills grouped by subject, strongest first inside each group; subjects by most recent practice. */
export function groupSkills(skills) {
  const groups = new Map();
  for (const s of skills || []) {
    const subject = s.subject || 'General';
    if (!groups.has(subject)) groups.set(subject, { subject, latest: 0, skills: [] });
    const g = groups.get(subject);
    g.skills.push(s);
    g.latest = Math.max(g.latest, s.updatedAt || 0);
  }
  return [...groups.values()]
    .sort((a, b) => b.latest - a.latest)
    .map((g) => ({ subject: g.subject, skills: g.skills.sort((a, b) => b.mastery - a.mastery) }));
}
