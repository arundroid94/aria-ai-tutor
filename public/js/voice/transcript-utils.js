// Pure transcript / state helpers. Ported from the official quickstart lib/conversation.ts.
// No DOM or SDK access — unit tested in Node (tests/transcript-utils.test.js).
import { speechText } from '../board/board-tags.js';

/** Mirrors agora-agent-client-toolkit TurnStatus. */
export const TurnStatus = Object.freeze({ IN_PROGRESS: 0, END: 1, INTERRUPTED: 2 });

/** Context messages injected by the server via /think start with this marker. */
export const SYSTEM_MARKER_RE = /^\s*\[(?:NOTEBOOK OBSERVATION|SYSTEM)/i;
export const isSystemText = (text) => SYSTEM_MARKER_RE.test(String(text || ''));

/** Fix compacted punctuation from some providers ("Hello.World" → "Hello. World"). */
export function normalizeTranscriptSpacing(text = '') {
  return String(text)
    .replace(/([.!?])([A-Za-z])/g, '$1 $2')
    .replace(/,([A-Za-z])/g, ', $1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Some payloads use Unix seconds, others milliseconds. */
export const normalizeTimestampMs = (ts) => (ts > 1e12 ? ts : ts * 1000);

/**
 * uid "0" is the toolkit's sentinel for local-user speech — remap to the real RTC uid
 * and tag each turn with its speaker role.
 */
export function normalizeTranscript(items = [], localUid, agentUid) {
  return items.map((item) => {
    const uid = item.uid === '0' || item.uid === 0 ? String(localUid) : String(item.uid);
    let role = uid === String(agentUid) ? 'teacher' : uid === String(localUid) ? 'student' : 'other';
    // Server-injected context (/think) is transcribed as user input — never treat it as the student.
    if (role !== 'teacher' && isSystemText(item.text)) role = 'system';
    return {
      id: `${uid}-${item.turn_id}-${item.stream_id ?? ''}`,
      turnId: item.turn_id,
      uid,
      role,
      // `raw` keeps Aria's [board {...}] tags for the board; `text` is what people read.
      raw: typeof item.text === 'string' ? item.text : '',
      text: typeof item.text === 'string' ? normalizeTranscriptSpacing(speechText(item.text)) : '',
      status: item.status,
      time: typeof item._time === 'number' ? normalizeTimestampMs(item._time) : undefined,
    };
  });
}

/** Completed (END + INTERRUPTED) turns as history; at most one IN_PROGRESS live turn. */
export function splitTranscript(turns = []) {
  const history = turns.filter((t) => t.status !== TurnStatus.IN_PROGRESS && t.text);
  const live = turns.find((t) => t.status === TurnStatus.IN_PROGRESS && t.text) || null;
  return { history, live };
}

/**
 * Map RTC connection + agent presence + toolkit agent state → avatar UI state.
 * Transport problems win over agent state (quickstart mapAgentVisualizerState).
 */
export function mapAgentUiState({ agentState, agentJoined, connectionState }) {
  if (connectionState === 'DISCONNECTED' || connectionState === 'DISCONNECTING') return 'disconnected';
  if (connectionState === 'RECONNECTING') return 'disconnected';
  if (connectionState === 'CONNECTING' || !agentJoined) return 'connecting';
  switch (agentState) {
    case 'listening': return 'listening';
    case 'thinking': return 'thinking';
    case 'speaking': return 'speaking';
    default: return 'ready';
  }
}

export function formatDuration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
