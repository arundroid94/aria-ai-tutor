// Detects when the student asks for a human tutor, and their yes/no to Aria's "Shall I call a tutor?".
// Pure — unit tested. Deliberately conservative: a missed trigger costs one retry; a false trigger only
// shows a card the student can dismiss (nothing is called until they agree).

const HUMAN = '(?:human|real|live|actual|personal|proper)';
const PERSON = '(?:teacher|tutor|person|expert|mentor|sir|madam|ma\'am|someone|somebody)';

const REQUEST_PATTERNS = [
  new RegExp(`\\b${HUMAN}\\s+${PERSON}\\b`, 'i'), // "a human tutor", "a real person"
  new RegExp(`\\b(?:talk|speak|connect|chat|get)\\s+(?:to|with|me\\s+to|me\\s+with)\\s+(?:a|an|the|my|some)?\\s*(?:human|${PERSON})\\b`, 'i'), // "talk to a tutor"
  new RegExp(`\\b(?:i\\s+(?:want|need|would\\s+like)|can\\s+i\\s+(?:get|have|talk|speak)|connect\\s+me|get\\s+me|call\\s+(?:a|my|the))\\b[^.?!]{0,30}\\b(?:human|tutor|teacher|person|someone|somebody)\\b`, 'i'),
  // Hinglish
  /\b(?:insaan|insan|asli\s+teacher|real\s+teacher|human\s+teacher|(?:teacher|tutor|sir|madam)\s+se\s+(?:baat|bat)|kisi\s+se\s+(?:baat|bat))\b/i,
];

/** Student asks to talk to a human tutor/teacher. */
export function detectHandoverRequest(text) {
  const t = String(text || '').trim();
  return t.length >= 8 && REQUEST_PATTERNS.some((re) => re.test(t));
}

const NO_RE = /\b(?:no|nope|nah|not\s+now|not\s+yet|don'?t|do\s+not|cancel|never\s*mind|stop|nahi|nahin|mat\s+karo|rehne\s+do)\b/i;
const YES_RE = /\b(?:yes|yeah|yep|yup|sure|ok|okay|please|go\s+ahead|do\s+it|call(?:\s+(?:a|the|them|one))?|haan|han|ji|theek\s+hai|bilkul|kar\s+do|karo)\b/i;

/** Short answers only: a long sentence that happens to contain "okay" is not a consent. */
const short = (t) => t.split(/\s+/).filter(Boolean).length <= 5;

export const detectConsent = (text) => {
  const t = String(text || '').trim();
  return t.length > 0 && short(t) && YES_RE.test(t) && !NO_RE.test(t);
};

export const detectDecline = (text) => {
  const t = String(text || '').trim();
  return t.length > 0 && short(t) && NO_RE.test(t);
};
