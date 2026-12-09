import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.js';

let server;
let base;

before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

test('GET /api/health returns ok', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.phase, 6);
});

test('GET /api/config exposes no secrets', async () => {
  const res = await fetch(`${base}/api/config`);
  assert.equal(res.status, 200);
  const text = await res.text();
  const body = JSON.parse(text);
  assert.equal(body.features.camera, true);
  assert.equal(body.features.conversationalAI, false); // tests never load .env
  assert.equal(body.voice.pipeline, 'cascading');
  assert.ok(body.voice.missing.includes('MURF_API_KEY'));
  // Only env var *names* may appear (in voice.missing); no key/secret fields or values.
  const { missing, ...voiceRest } = body.voice;
  assert.ok(missing.every((m) => /^[A-Z_]+$/.test(m)));
  assert.doesNotMatch(JSON.stringify({ ...body, voice: voiceRest }), /api_?key|secret|certificate/i);
  for (const v of Object.values(body.integrationsConfigured)) assert.equal(typeof v, 'boolean');
});

test('serves index.html with security headers', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(res.headers.get('permissions-policy'), /camera=\(self\)/);
  assert.ok(res.headers.get('content-security-policy'));
  assert.match(await res.text(), /Learning Companion/);
});

test('serves ES modules with JS mime type', async () => {
  const res = await fetch(`${base}/js/app.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/javascript/);
});

test('unknown routes return 404', async () => {
  assert.equal((await fetch(`${base}/nope.txt`)).status, 404);
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
});

test('blocks path traversal', async () => {
  const res = await fetch(`${base}/..%2f..%2fpackage.json`);
  assert.ok([403, 404].includes(res.status));
  assert.doesNotMatch(await res.text(), /"scripts"/);
});

test('rejects non-GET for static files', async () => {
  assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
});

test('board bundle route: serves only inside vendor-build/excalidraw, no traversal', async () => {
  const bad = await fetch(`${base}/vendor/excalidraw/..%2F..%2Fpackage.json`);
  assert.ok([403, 404].includes(bad.status));
  const odd = await fetch(`${base}/vendor/excalidraw/a%20b.js`);
  assert.equal(odd.status, 403);
  const missing = await fetch(`${base}/vendor/excalidraw/does-not-exist.js`);
  assert.equal(missing.status, 404);
});

test('CSP allows inline styles for the board engine but not inline scripts', async () => {
  const res = await fetch(`${base}/`);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /style-src 'self' 'unsafe-inline'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
});

test('avatar: separate RTC uid exposed, disabled without Anam keys', async () => {
  const body = await (await fetch(`${base}/api/config`)).json();
  assert.equal(body.voice.avatarUid, '123457');
  assert.notEqual(body.voice.avatarUid, body.voice.agentUid);
  assert.equal(body.features.avatar, false); // tests never load .env
});

test('lab pages: on in development, off in production unless LAB_ENABLED=true', async () => {
  const { labAllowed } = await import('../services/config.js');
  assert.equal(labAllowed('development', ''), true);
  assert.equal(labAllowed(undefined, ''), true);
  assert.equal(labAllowed('production', ''), false);
  assert.equal(labAllowed('production', 'true'), true);
  assert.equal(labAllowed('production', 'yes'), false);
});
