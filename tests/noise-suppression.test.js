// AI Noise Suppression (agora-extension-ai-denoiser): browser support rules, vendor serving, CSP.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ainsSupport, STRENGTHS } from '../public/js/voice/noise-suppression.js';
import { createServer } from '../server.js';

const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const EDGE_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';
const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36';

test('ainsSupport: desktop Chrome/Edge yes; Safari, mobile, iPad, no Wasm → no', () => {
  assert.equal(ainsSupport({ userAgent: CHROME_MAC }).ok, true);
  assert.equal(ainsSupport({ userAgent: EDGE_WIN }).ok, true);
  assert.match(ainsSupport({ userAgent: SAFARI_MAC }).reason, /Safari/);
  assert.match(ainsSupport({ userAgent: ANDROID }).reason, /mobile/);
  assert.equal(ainsSupport({ userAgent: SAFARI_MAC, maxTouchPoints: 5 }).ok, false, 'iPadOS reports as Macintosh');
  assert.equal(ainsSupport({ userAgent: CHROME_MAC, compatible: false }).ok, false);
  assert.deepEqual(STRENGTHS, { soft: 'SOFT', strong: 'AGGRESSIVE' });
});

let server; let base;
before(async () => { server = createServer(); await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => new Promise((r) => server.close(r)));

test('vendor: extension module + Wasm are allowlisted (503 until npm install); nothing else in the folder', async () => {
  for (const p of ['/vendor/ai-denoiser.mjs', '/vendor/ai-denoiser/ai_denoiser_module_simd.wasm', '/vendor/ai-denoiser/ai_denoiser_module.wasm']) {
    const res = await fetch(`${base}${p}`);
    assert.ok([200, 503].includes(res.status), `${p} → ${res.status}`);
    if (res.status === 200 && p.endsWith('.wasm')) assert.equal(res.headers.get('content-type'), 'application/wasm');
  }
  assert.equal((await fetch(`${base}/vendor/ai-denoiser/../package.json`)).status, 404);
  assert.equal((await fetch(`${base}/vendor/ai-denoiser/other.wasm`)).status, 404);
});

test('CSP lets the extension run its blob AudioWorklet and Wasm', async () => {
  const csp = (await fetch(`${base}/`)).headers.get('content-security-policy');
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval' blob:/);
});
