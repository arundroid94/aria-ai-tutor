// Learning model (Phase 6.2): skill mastery and what Aria is told about a returning student.
// Pure — unit tested (tests/memory-learning.test.js).

export const OUTCOMES = { mastered: 1, progressing: 0.6, struggling: 0.2 };
export const STRONG = 0.8;
export const WEAK = 0.7;

/** Stable key for a skill so the same skill from different sessions merges. */
export function skillKey(subject, label) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return `${norm(subject) || 'general'}|${norm(label)}`;
}

/** Mastery 0–1: first evidence sets it, later evidence moves it 40% of the way. */
export function updateMastery(old, outcome) {
  const score = OUTCOMES[outcome];
  if (score === undefined) return old ?? null;
  if (old === null || old === undefined) return score;
  return Math.round((0.6 * old + 0.4 * score) * 1000) / 1000;
}

export function daysAgo(ts, now = Date.now()) {
  const d = Math.floor((startOfDay(now) - startOfDay(ts)) / 86400000);
  return d <= 0 ? 'earlier today' : d === 1 ? 'yesterday' : `${d} days ago`;
}
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

/**
 * profile: { sessions, last: { endedAt, summary, topics[], nextSteps[] }, skills[], misconceptions[], prefs }
 * → short block appended to Aria's instructions ('' for a new student). Kept under ~1 000 chars.
 */
export function describeMemory(profile, now = Date.now()) {
  if (!profile || !profile.last) return '';
  const { last, skills = [], misconceptions = [], prefs = {} } = profile;
  const lines = ['# What you remember about this student (from earlier sessions)'];
  lines.push(`- Sessions so far: ${profile.sessions}. Last session (${daysAgo(last.endedAt, now)}): ${clip(last.summary, 260)}`);
  if (last.nextSteps?.length) lines.push(`- Planned next: ${clip(last.nextSteps[0], 140)}`);
  const practising = skills.filter((s) => s.mastery < WEAK).slice(0, 4).map((s) => s.label);
  if (practising.length) lines.push(`- Still practising: ${practising.join('; ')}`);
  if (misconceptions.length) lines.push(`- Mistakes to watch for: ${misconceptions.slice(0, 3).map((m) => clip(m.description, 110)).join('; ')}`);
  const strong = skills.filter((s) => s.mastery >= STRONG).slice(0, 3).map((s) => s.label);
  if (strong.length) lines.push(`- Already strong at: ${strong.join('; ')}`);
  if (prefs.mode === 'worked') lines.push('- Prefers WORKED EXAMPLES (start in that mode).');
  if (prefs.mode === 'guided') lines.push('- Likes to try steps themselves (GUIDED mode).');
  if (prefs.language === 'hinglish') lines.push('- Often speaks Hinglish: switch if they do.');
  lines.push('Use this naturally: offer to continue or revisit a weak skill, and when a listed mistake appears, address it directly. Mention only what is listed here, never invent past events, and never read this list aloud.');
  return lines.join('\n');
}

/** Spoken greeting for a returning student (plain words — it goes straight to TTS). */
export function greetingFor(profile, name = 'Aria') {
  const topic = profile?.last?.topics?.[0];
  if (!topic) return null;
  const what = String(topic.topic || topic.subject).replace(/[[\]{}\\^_$]/g, '').slice(0, 60);
  return `Welcome back! It's ${name}. Last time we worked on ${what}. Shall we carry on with that, or start something new today?`;
}
