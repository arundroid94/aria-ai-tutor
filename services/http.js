// Minimal HTTP helpers: JSON responses, security headers, static file serving.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
};

// CSP. Scripts stay same-origin (SDKs are served from /vendor). Agora RTC/RTM connect to many
// regional edge hosts over HTTPS/WSS, so connect-src allows any secure origin (see docs/DECISIONS.md D14).
const CSP = [
  "default-src 'self'",
  // blob: + 'wasm-unsafe-eval': the AI noise suppression extension loads its AudioWorklet from a blob URL
  // and instantiates Wasm (docs: AI Noise Suppression → Web, CSP).
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  // 'unsafe-inline': the sealed Excalidraw bundle and MathJax inject <style> elements (docs/DECISIONS.md D27).
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' blob: data:",
  "media-src 'self' blob: mediastream:",
  "connect-src 'self' https: wss:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
].join('; ');

// Browser SDK builds served from node_modules (no bundler). Allowlist only.
const VENDOR_FILES = {
  '/vendor/agora-rtc-sdk-ng.mjs': 'agora-rtc-sdk-ng/AgoraRTC_N-production.esm.mjs',
  '/vendor/agora-rtm.js': 'agora-rtm/agora-rtm.js',
  '/vendor/agora-agent-client-toolkit.mjs': 'agora-agent-client-toolkit/dist/index.mjs',
  '/vendor/mathjax/tex-svg-full.js': 'mathjax/es5/tex-svg-full.js',
  '/vendor/ai-denoiser.mjs': 'agora-extension-ai-denoiser/index.es.js',
};
// AI Noise Suppression Wasm (the extension fetches `${assetsPath}/<file>`; SIMD build when supported).
const VENDOR_ASSETS = {
  '/vendor/ai-denoiser/ai_denoiser_module_simd.wasm': 'agora-extension-ai-denoiser/external/ai_denoiser_module_simd.wasm',
  '/vendor/ai-denoiser/ai_denoiser_module.wasm': 'agora-extension-ai-denoiser/external/ai_denoiser_module.wasm',
};

// Teaching board: Excalidraw sealed into one ESM bundle (+ code-split chunks, CSS, fonts) by
// scripts/build-vendor.mjs into vendor-build/excalidraw/. Served read-only, no directory listing.
const BOARD_PREFIX = '/vendor/excalidraw/';
const BOARD_FILE_RE = /^[A-Za-z0-9_\-./]+$/;

async function serveFile(req, res, filePath, cache) {
  const info = await stat(filePath);
  if (!info.isFile()) throw new Error('not a file');
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': cache,
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(filePath).pipe(res);
}

export async function serveVendor(req, res, nodeModulesDir) {
  const { pathname } = new URL(req.url, 'http://local');
  if (pathname.startsWith(BOARD_PREFIX)) {
    const rel = pathname.slice(BOARD_PREFIX.length);
    const root = path.join(path.dirname(nodeModulesDir), 'vendor-build', 'excalidraw');
    const filePath = path.normalize(path.join(root, rel));
    if (!BOARD_FILE_RE.test(rel) || rel.includes('..') || !filePath.startsWith(root + path.sep)) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    try {
      return await serveFile(req, res, filePath, 'public, max-age=3600');
    } catch {
      return sendJson(res, 404, { error: 'Board bundle file missing. Run: npm install (builds vendor-build/excalidraw)' });
    }
  }
  if (VENDOR_ASSETS[pathname]) {
    try {
      return await serveFile(req, res, path.join(nodeModulesDir, VENDOR_ASSETS[pathname]), 'public, max-age=86400');
    } catch {
      return sendJson(res, 503, { error: 'AI noise suppression files missing. Run: npm install' });
    }
  }
  const rel = VENDOR_FILES[pathname];
  if (!rel) return sendJson(res, 404, { error: 'Unknown vendor file' });
  const filePath = path.join(nodeModulesDir, rel);
  try {
    const info = await stat(filePath);
    res.writeHead(200, {
      'Content-Type': MIME['.js'],
      'Content-Length': info.size,
      'Cache-Control': 'public, max-age=3600',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(filePath).pipe(res);
  } catch {
    sendJson(res, 503, { error: `SDK file missing (${rel}). Run: npm install` });
  }
}

/** Read a small JSON request body. Rejects > maxBytes or invalid JSON with err.status. */
export function readJson(req, maxBytes = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  res.setHeader('Content-Security-Policy', CSP);
}

export function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': MIME['.json'],
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

export async function serveStatic(req, res, publicDir) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
  } catch {
    return sendJson(res, 400, { error: 'Bad request' });
  }
  if (pathname.endsWith('/')) pathname += 'index.html';

  const filePath = path.normalize(path.join(publicDir, pathname));
  if (!filePath.startsWith(publicDir + path.sep)) {
    return sendJson(res, 403, { error: 'Forbidden' });
  }

  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(filePath).pipe(res);
  } catch {
    sendJson(res, 404, { error: 'Not found' });
  }
}
