// What to practise (Phase 6.4). Shared by the Progress panel and the server. Pure — unit tested.
//   weak:   the most repeated open mistake → else the weakest skill still being practised
//   lesson: the topic on the board right now

/** profile (from the learning store) → { kind, skill, subject?, focus? } | null */
export function weakTarget(profile) {
  const mis = [...(profile?.misconceptions || [])].sort((a, b) => (b.times || 1) - (a.times || 1) || (b.lastSeen || 0) - (a.lastSeen || 0))[0];
  if (mis) return { kind: 'mistake', skill: mis.skill || mis.description, focus: mis.description };
  const skill = [...(profile?.skills || [])].filter((s) => s.mastery < 0.7).sort((a, b) => a.mastery - b.mastery)[0];
  if (skill) return { kind: 'skill', skill: skill.label, subject: skill.subject || undefined };
  return null;
}

/** Current board topic → target (null when nothing is on the board). */
export function lessonTarget(topic, subject) {
  const t = String(topic || '').trim();
  return t ? { kind: 'lesson', skill: t.slice(0, 100), subject: subject ? String(subject).slice(0, 40) : undefined } : null;
}
