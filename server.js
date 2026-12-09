// Agora AI Learning Companion — lightweight Node.js server (node:http, no framework).
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { config, voiceReady, voiceMissing } from './services/config.js';
import { apiRoutes } from './routes/api.js';
import { agentRoutes } from './routes/agent.js';
import { visionRoutes } from './routes/vision.js';
import { memoryRoutes } from './routes/memory.js';
import { handoverRoutes } from './routes/handover.js';
import { memoryReady, finishAll } from './services/memory/index.js';
import { setSecurityHeaders, sendJson, serveStatic, serveVendor } from './services/http.js';
import { stopAllAgents } from './services/agora.js';

const routes = { ...apiRoutes, ...agentRoutes, ...visionRoutes, ...memoryRoutes, ...handoverRoutes };

export function createServer() {
  return http.createServer(async (req, res) => {
    setSecurityHeaders(res);
    const { pathname } = new URL(req.url, 'http://local');

    try {
      if (pathname.startsWith('/api/')) {
        const handler = routes[`${req.method} ${pathname}`];
        if (!handler) return sendJson(res, 404, { error: 'Unknown API route' });
        return await handler(req, res);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendJson(res, 405, { error: 'Method not allowed' });
      }
      if (pathname.startsWith('/vendor/')) return await serveVendor(req, res, config.nodeModulesDir);
      if (pathname.startsWith('/lab/') && !config.labEnabled) return sendJson(res, 404, { error: 'Not found' });
      return await serveStatic(req, res, config.publicDir);
    } catch (err) {
      console.error('[server] request failed:', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error' });
      else res.end();
    }
  });
}

// Start only when run directly (tests import createServer).
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createServer();
  server.listen(config.port, config.host, () => {
    console.log(`\n  ◆ Agora AI Learning Companion  v${config.version} · Phase ${config.phase}`);
    console.log(`  → http://localhost:${config.port}`);
    const v = config.voice;
    console.log(voiceReady()
      ? `  Voice agent: ready — ARES (${v.asrLanguage}) → ${v.llmProvider} ${v[v.llmProvider].model} → Murf ${v.murf.model}`
      : `  Voice agent: not configured — missing ${voiceMissing().join(', ')}`);
    console.log(memoryReady()
      ? `  Learning memory: ${config.memory.file.startsWith(config.root) ? path.relative(config.root, config.memory.file) : config.memory.file} (local SQLite)\n`
      : `  Learning memory: off\n`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`Port ${config.port} is in use. Set PORT in .env.`);
    else console.error(err);
    process.exit(1);
  });

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    const stopped = await Promise.race([stopAllAgents(), new Promise((r) => setTimeout(() => r(0), 4000))]);
    if (stopped) console.log(`Stopped ${stopped} active agent(s).`);
    finishAll('server_stopped');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
