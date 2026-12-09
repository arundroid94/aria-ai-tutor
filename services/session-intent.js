// How a lesson starts (landing page cards). The intent shapes Aria's opening greeting and one short
// instruction appended to her prompt. Pure — unit tested (tests/landing.test.js).
//   new       — normal opening (returning students still get "welcome back")
//   continue  — pick up the last topic from the planned next step
//   practice  — open with a practice round on the weak spot (the browser starts the checked set)
//   homework  — ask for the notebook under the camera straight away

export const INTENTS = ['new', 'continue', 'practice', 'homework'];
export const normalizeIntent = (v) => (INTENTS.includes(v) ? v : 'new');

const plain = (s, n = 60) => String(s || '').replace(/[[\]{}\\^_$]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * { intent, profile, weak? } → { greeting: string|null, instruction: string }
 * greeting null = keep the default/returning greeting.
 */
export function startPlan({ intent, profile = null, weak = null, name = 'Aria' }) {
  const i = normalizeIntent(intent);
  const lastTopic = profile?.last?.topics?.[0];
  const topic = plain(lastTopic?.topic || lastTopic?.subject);
  const next = plain(profile?.last?.nextSteps?.[0], 140);
  if (i === 'continue' && topic) {
    return {
      greeting: `Welcome back! It's ${name}. Let's carry on with ${topic}. Ready?`,
      instruction: `# How this lesson starts\nThe student chose "Continue". In your first reply, recap ${topic} in one or two sentences on the board, then continue${next ? ` with the planned next step: ${next}` : ' from where you stopped'}.`,
    };
  }
  if (i === 'practice') {
    const skill = plain(weak?.skill || topic, 80);
    return {
      greeting: skill ? `Hi! It's ${name}. Let's warm up with a few practice problems on ${skill}.` : `Hi! It's ${name}. Let's warm up with a few practice problems.`,
      instruction: '# How this lesson starts\nThe student chose "Practise". A practice round message will arrive in a moment; until then, wait briefly and do not start another topic.',
    };
  }
  if (i === 'homework') {
    return {
      greeting: `Hi! It's ${name}. Put your notebook under the camera and tell me which question you're working on.`,
      instruction: '# How this lesson starts\nThe student chose "Check my homework". When they name a question or ask you to look, reply exactly "Sure, let me take a look." and wait for the notebook observation.',
    };
  }
  return { greeting: null, instruction: '' };
}
