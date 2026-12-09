// Detects when the student is asking Aria to look at their page. Pure — unit tested.
// Deliberately conservative: a missed trigger costs one "can you look?" retry; a false
// trigger costs a vision call and an unsolicited comment.

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20,
};

const QUESTION_RE = /\b(?:question|problem|sum|exercise|q)\s*(?:number|no\.?|#)?\s*(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/i;

const CHECK_PATTERNS = [
  /\b(?:check|verify|review|mark|correct)\b[^.?!]{0,70}\b(?:step|steps|work|working|answer|solution|notebook|this|it|my|line|sum|camera|page|book)\b/i,
  /\b(?:look|see)\b[^.?!]{0,15}\b(?:camera|page|notebook|book)\b/i,
  /\bhelp\b[^.?!]{0,30}\b(?:step|line|working)\b/i,
  /\b(?:look|see)\b[^.?!]{0,25}\b(?:at\s+)?(?:my|this|the)\s+(?:step|steps|work|working|answer|solution|notebook|page|book|line|sum|question)\b/i,
  /\b(?:is|was|are)\s+(?:this|it|that|my\b[^.?!]{0,30})\s+(?:right|correct|wrong|ok|okay)\b/i,
  /\b(?:did|have)\s+i\s+(?:do|done|get|got|make|made)\b[^.?!]{0,30}\b(?:right|correct|wrong|mistake)\b/i,
  /\bwhere\b[^.?!]{0,30}\b(?:mistake|wrong|error)\b/i,
  /\bcan\s+you\s+see\b/i,
  /\bwhat(?:'s|\s+is)\s+(?:on|in)\s+(?:my|the)\s+(?:page|book|notebook)\b/i,
  // Hinglish
  /\b(?:dekho|dekhiye|dekh\s+lo|check\s+karo|check\s+kijiye|sahi\s+hai|galat\s+hai)\b/i,
];

/** Student starts working on a problem → begin following the page (auto-sync on). */
const START_RE = /\b(?:i(?:'m|\s+am)\s+(?:working\s+on|doing|solving|trying|starting|on)|let(?:'s|\s+us)\s+(?:do|start|solve|try)|i(?:'ll|\s+will)\s+(?:do|solve|try)|start(?:ing)?\s+(?:question|problem|sum|exercise))\b/i;
/** Student is finished → stop following the page (auto-sync off). */
const END_RE = /\b(?:i(?:'m|\s+am)\s+(?:done|finished)|i(?:'ve|\s+have)\s+(?:done|finished)|(?:all\s+)?done\s+(?:now|with)|finished\s+(?:it|this|now)|next\s+(?:question|problem|one|sum)|that(?:'s|\s+is)\s+(?:all|it\s+for)|let(?:'s|\s+us)\s+(?:stop|move\s+on)|stop\s+(?:checking|watching)|ho\s+gaya)\b/i;

export function detectProblemStart(text) {
  const t = String(text || '');
  const q = t.match(QUESTION_RE);
  if (q) {
    const raw = q[1].toLowerCase();
    return { label: `Question ${NUMBER_WORDS[raw] ?? Number(raw)}` };
  }
  return START_RE.test(t) ? { label: 'Current problem' } : null;
}

export const detectProblemEnd = (text) => END_RE.test(String(text || ''));

/** Aria's own acknowledgement ("let me take a look") — she decided she needs to see the page. */
export const isLookAcknowledgement = (text) => /\blet\s+me\s+(?:take\s+a\s+)?(?:look|see|check)\b/i.test(String(text || ''));

const EXPLAIN_RE = /\b(?:explain|solve|help|do|read|understand|teach)\b/i;

/** @returns {{kind: 'textbook_question'|'check_work', questionNumber?: number} | null} */
export function detectVisualIntent(text) {
  const t = String(text || '').trim();
  if (t.length < 6) return null;

  const q = t.match(QUESTION_RE);
  if (q && (EXPLAIN_RE.test(t) || /\b(?:what|how|look|see|check)\b/i.test(t))) {
    const raw = q[1].toLowerCase();
    return { kind: 'textbook_question', questionNumber: NUMBER_WORDS[raw] ?? Number(raw) };
  }
  if (CHECK_PATTERNS.some((re) => re.test(t))) return { kind: 'check_work' };
  return null;
}
