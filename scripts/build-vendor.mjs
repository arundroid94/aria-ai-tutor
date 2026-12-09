#!/usr/bin/env node
// Builds the sealed teaching-board bundle: Excalidraw (React inside) + mermaid-to-excalidraw,
// exposed to the app through a small vanilla facade (vendor-src/board-engine.js).
// Output: vendor-build/excalidraw/{board.js, chunk-*.js, board.css, fonts/…} served at /vendor/excalidraw/.
// Runs on `npm install` (postinstall) and `npm run build:vendor`.
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outdir = path.join(root, 'vendor-build', 'excalidraw');
const exists = (p) => stat(p).then(() => true, () => false);

let esbuild;
try {
  esbuild = await import('esbuild');
} catch {
  console.warn('[build-vendor] esbuild not installed — skipping board bundle (run: npm install).');
  process.exit(0);
}
if (!(await exists(path.join(root, 'node_modules', '@excalidraw', 'excalidraw')))) {
  console.warn('[build-vendor] @excalidraw/excalidraw not installed — skipping board bundle.');
  process.exit(0);
}

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

const started = Date.now();
const result = await esbuild.build({
  entryPoints: { board: path.join(root, 'vendor-src', 'board-engine.js') },
  outdir,
  bundle: true,
  format: 'esm',
  splitting: true, // mermaid (large) loads only when a diagram is drawn
  minify: true,
  target: ['chrome110', 'safari16', 'firefox115'],
  conditions: ['production'],
  define: { 'process.env.NODE_ENV': '"production"', 'process.env.IS_PREACT': '"false"' },
  chunkNames: 'chunk-[hash]',
  assetNames: 'assets/[name]-[hash]',
  loader: { '.woff2': 'file', '.ttf': 'file', '.png': 'file', '.svg': 'file' },
  metafile: true,
  logLevel: 'warning',
  legalComments: 'none',
});

// Self-hosted fonts (Excalidraw otherwise downloads them from a CDN; our CSP forbids that).
// Docs: copy dist/prod/fonts and set window.EXCALIDRAW_ASSET_PATH to the serving path.
const fontsSrc = path.join(root, 'node_modules', '@excalidraw', 'excalidraw', 'dist', 'prod', 'fonts');
if (await exists(fontsSrc)) await cp(fontsSrc, path.join(outdir, 'fonts'), { recursive: true });
else console.warn('[build-vendor] Excalidraw fonts folder not found at', fontsSrc);

const outputs = Object.entries(result.metafile.outputs);
const total = outputs.reduce((n, [, o]) => n + o.bytes, 0);
const main = outputs.find(([f]) => f.endsWith('board.js'));
console.log(`[build-vendor] board bundle: ${outputs.length} files, ${(total / 1048576).toFixed(1)} MB total, entry ${(main[1].bytes / 1048576).toFixed(1)} MB (${Date.now() - started} ms)`);
