// Client-side constants. Server-provided config is loaded at runtime via api.config().

export const HEALTH_POLL_MS = 15000;
export const MAX_CAPTURES = 24; // in-memory only; object URLs are revoked beyond this
export const TEACHER_LABEL = 'Aria';

export const AGENT_STATES = Object.freeze({
  idle: { label: 'Offline', desc: 'Start a session to meet your AI teacher.' },
  connecting: { label: 'Connecting', desc: 'Joining your learning session…' },
  ready: { label: 'Ready', desc: 'Ask me about any step you’re stuck on.' },
  listening: { label: 'Listening', desc: 'Go ahead — I’m listening.' },
  thinking: { label: 'Thinking', desc: 'Working out the best hint…' },
  speaking: { label: 'Speaking', desc: 'Explaining the next step.' },
  disconnected: { label: 'Reconnecting', desc: 'Connection interrupted. Trying to reconnect…' },
});
