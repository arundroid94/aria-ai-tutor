import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TurnStatus, normalizeTranscript, normalizeTranscriptSpacing, normalizeTimestampMs,
  splitTranscript, mapAgentUiState, formatDuration,
} from '../public/js/voice/transcript-utils.js';

test('spacing normalisation', () => {
  assert.equal(normalizeTranscriptSpacing('Hello.World,again  now'), 'Hello. World, again now');
});

test('timestamps: seconds → ms, ms unchanged', () => {
  assert.equal(normalizeTimestampMs(1_700_000_000), 1_700_000_000_000);
  assert.equal(normalizeTimestampMs(1_700_000_000_000), 1_700_000_000_000);
});

test('uid "0" remaps to local student; agent uid is teacher', () => {
  const turns = normalizeTranscript([
    { uid: '0', turn_id: 1, text: 'hi', status: TurnStatus.END },
    { uid: '123456', turn_id: 1, text: 'Hello!', status: TurnStatus.END },
  ], '5555', '123456');
  assert.deepEqual(turns.map((t) => [t.uid, t.role]), [['5555', 'student'], ['123456', 'teacher']]);
});

test('split: history keeps END + INTERRUPTED, live is IN_PROGRESS', () => {
  const turns = normalizeTranscript([
    { uid: '123456', turn_id: 0, text: 'Hi', status: TurnStatus.END },
    { uid: '123456', turn_id: 1, text: 'Cut', status: TurnStatus.INTERRUPTED },
    { uid: '0', turn_id: 2, text: 'typing', status: TurnStatus.IN_PROGRESS },
    { uid: '0', turn_id: 3, text: '', status: TurnStatus.END },
  ], '1', '123456');
  const { history, live } = splitTranscript(turns);
  assert.equal(history.length, 2);
  assert.equal(live.text, 'typing');
});

test('agent UI state mapping: transport problems win', () => {
  assert.equal(mapAgentUiState({ agentState: 'speaking', agentJoined: true, connectionState: 'RECONNECTING' }), 'disconnected');
  assert.equal(mapAgentUiState({ agentState: null, agentJoined: false, connectionState: 'CONNECTED' }), 'connecting');
  assert.equal(mapAgentUiState({ agentState: 'thinking', agentJoined: true, connectionState: 'CONNECTED' }), 'thinking');
  assert.equal(mapAgentUiState({ agentState: 'silent', agentJoined: true, connectionState: 'CONNECTED' }), 'ready');
});

test('formatDuration', () => {
  assert.equal(formatDuration(65_000), '01:05');
});
