// Agent/token route contracts. Runs without .env (NODE_ENV=test), so Agora is "not configured".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.js';
import { resolveUid, isValidChannel, generateChannelName, describeAgentError } from '../services/agora.js';

let server;
let base;
const post = (path, body, raw) => fetch(`${base}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: raw ?? JSON.stringify(body),
});

before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

test('token route reports missing configuration with 503 (no secrets leaked)', async () => {
  const res = await fetch(`${base}/api/agora/token`);
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.match(body.error, /AGORA_APP_ID/);
  assert.equal(body.token, undefined);
});

test('token route rejects invalid channel names', async () => {
  const res = await fetch(`${base}/api/agora/token?channel=${encodeURIComponent('bad channel!')}`);
  assert.equal(res.status, 400);
});

test('agent start validates body', async () => {
  assert.equal((await post('/api/agent/start', {})).status, 400);
  assert.equal((await post('/api/agent/start', { requester_id: 'abc', channel_name: 'c1' })).status, 400);
  assert.equal((await post('/api/agent/start', null, '{not json')).status, 400);
});

test('agent start with valid body but no config → 503', async () => {
  const res = await post('/api/agent/start', { requester_id: '12345', channel_name: 'alc-1-abc' });
  assert.equal(res.status, 503);
});

test('agent stop validates agent_id', async () => {
  assert.equal((await post('/api/agent/stop', {})).status, 400);
  assert.equal((await post('/api/agent/stop', { agent_id: '../x' })).status, 400);
});

test('agent prefs validates agent_id and needs a live session', async () => {
  assert.equal((await post('/api/agent/prefs', {})).status, 400);
  assert.equal((await post('/api/agent/prefs', { agent_id: '../x', prefs: {} })).status, 400);
  assert.equal((await post('/api/agent/prefs', { agent_id: 'unknown-agent-1', prefs: { style: 'quick' } })).status, 409);
});

test('oversized bodies are rejected', async () => {
  const res = await post('/api/agent/start', null, JSON.stringify({ pad: 'x'.repeat(20000) })).catch(() => null);
  assert.ok(!res || res.status === 413);
});

test('vendor route serves only allowlisted files', async () => {
  assert.equal((await fetch(`${base}/vendor/evil.js`)).status, 404);
  const rtc = await fetch(`${base}/vendor/agora-rtc-sdk-ng.mjs`);
  assert.ok([200, 503].includes(rtc.status)); // 503 until `npm install`
  if (rtc.status === 200) assert.match(rtc.headers.get('content-type'), /javascript/);
});

test('CSP allows Agora connections but keeps scripts same-origin', async () => {
  const csp = (await fetch(`${base}/`)).headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /connect-src 'self' https: wss:/);
});

test('helpers', () => {
  assert.equal(resolveUid('42'), 42);
  const r = resolveUid('nope');
  assert.ok(r >= 1000 && r < 10_000_000);
  assert.ok(isValidChannel(generateChannelName()));
  assert.ok(!isValidChannel('a b'));
  assert.equal(describeAgentError({ statusCode: 401 }).status, 502);
  assert.equal(describeAgentError({ statusCode: 409 }).status, 409);
});

test('openaiParams: classic vs reasoning models', async () => {
  const { openaiParams } = await import('../services/agora.js');
  const assert = (await import('node:assert/strict')).default;
  assert.deepEqual(openaiParams('gpt-4o-mini'), { max_tokens: 900, temperature: 0.5 });
  assert.deepEqual(openaiParams('gpt-4.1'), { max_tokens: 900, temperature: 0.5 });
  const r = openaiParams('gpt-5.5', 'minimal');
  assert.equal(r.reasoning_effort, 'minimal');
  assert.ok(r.max_completion_tokens && !('temperature' in r) && !('max_tokens' in r));
});
