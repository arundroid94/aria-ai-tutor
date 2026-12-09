// Aria's join payload: ARES → OpenAI → Murf → Anam, as configured by startAgent().
import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  AGORA_APP_ID: 'a'.repeat(32), AGORA_APP_CERTIFICATE: 'b'.repeat(32), OPENAI_API_KEY: 'sk-test', OPENAI_LLM_MODEL: 'gpt-5.5',
  MURF_API_KEY: 'murf-test', MURF_VOICE_ID: 'Anisha', ASR_LANGUAGE: 'en-IN', ANAM_API_KEY: 'anam-test', ANAM_AVATAR_ID: 'aria-avatar',
});

const bodies = [];
globalThis.fetch = async (url, init) => {
  if (String(url).includes('/join')) bodies.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ agent_id: `AG${bodies.length}`, status: 'RUNNING', create_ts: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
};
console.log = () => {}; // the debug request log

const { startAgent, redactProperties } = await import('../services/agora.js');
const { buildTeacherInstructions } = await import('../services/teacher-prompt.js');

test('Aria pipeline: ARES en-IN, Murf, Anam avatar, teacher prompt', async () => {
  await startAgent({ channel: 'c1', requesterUid: 42, grade: 7 });
  const p = bodies.at(-1).properties;
  assert.equal(p.asr.language, 'en-IN');
  assert.equal(p.turn_detection.language, undefined);
  assert.equal(p.tts.vendor, 'murf');
  assert.deepEqual(p.tts.skip_patterns, [4]);
  assert.equal(p.avatar.params.avatar_id, 'aria-avatar');
  assert.equal(p.llm.system_messages[0].content, buildTeacherInstructions({ grade: 7, memory: '', prefs: { style: 'interactive', speed: 'normal', language: 'auto' } }));
});

test('redactProperties hides keys and tokens at any depth', () => {
  const r = redactProperties({ token: 'abc', llm: { api_key: 'sk-1', params: { model: 'x' } }, tts: { params: { key: 'm' } }, avatar: { params: { agora_token: 't' } }, list: [{ apiKey: 'z' }] });
  assert.equal(r.token, '<redacted>');
  assert.equal(r.llm.api_key, '<redacted>');
  assert.equal(r.llm.params.model, 'x');
  assert.equal(r.tts.params.key, '<redacted>');
  assert.equal(r.avatar.params.agora_token, '<redacted>');
  assert.equal(r.list[0].apiKey, '<redacted>');
});
